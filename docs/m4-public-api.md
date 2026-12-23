# M4 · Stable extension API, workspace sync, archive, and compatibility notes

This document is the entry point for third-party developers. The stable surface is `Zotero.GroupTab.api`; anything not documented here is internal and may change.

## 1. `Zotero.GroupTab.api` (API version 1)

Available once Group Tab is ready. A third-party plugin should wait for it (poll or subscribe to `app:ready` after the API exists):

```js
const api = Zotero.GroupTab.api; // { apiVersion: 1, createExtension, extensions, execute, getWindowIds, getSnapshot }
const ext = api.createExtension({
  id: "my-plugin",            // [a-zA-Z0-9][a-zA-Z0-9._-]*
  name: "My Plugin",
  version: "1.0.0",
});
```

Each extension is **scoped**: all contributions get the owner `ext:<id>`. Calling `ext.dispose()` removes exactly that extension's commands, menus, slots, palette providers, settings sections and event hooks. It never disables or unregisters a core feature.

### Extension API

| Method | Purpose |
| --- | --- |
| `ext.registerCommand({ id, title, description?, palette?, run(args, ctx) })` | Register a command. `ctx` is `{ windowId?, execute(commandId, args?), toast(message, level?) }`. `title` may be an FTL id or a plain label. |
| `ext.registerMenu({ id, surface, label, commandId, args?, when?, priority?, danger?, separatorBefore? })` | Add an item to the group or tab context menu. `surface` is `"group"` or `"tab"`. `args` can be an object or `(context) => object`. |
| `ext.registerSlot({ id, slot, title?, icon?, priority?, when?, render(context) })` | Render into an open slot. Useful slots: `hub.panels` (tools hub tabs), `tabbar.groupChip.after` (chip add-ons; receives `group`, `placement`), `panel.group.after` (sidebar group add-ons), `prefs.sections`, `statusbar.items`. `render` receives `{ document, windowId, l10n, services, snapshot, execute, refresh, close }` in the hub. |
| `ext.registerPaletteProvider({ id, search(query, context) })` | Add results to the quick switcher. Provider ids are namespaced as `<extensionId>:<id>`. |
| `ext.registerSettingsSection(def)` | Pass-through for a `settingsSections` contribution (advanced; see `src/features/*/index.ts` examples). |
| `ext.on(event, handler)` / `ext.before(event, handler)` | Subscribe to kernel events / register a cancellable interceptor. `before` handlers may return `{ cancel, reason }` or `{ patch }`; return `undefined` to continue. |
| `ext.execute(commandId, args?, windowId?)` | Execute any registered command through the audited command bus. |
| `ext.toast(message, level?)` | Short notice in every open window. |
| `ext.getWindowIds()` / `ext.getSnapshot(windowId)` | Read-only window ids and the public window snapshot (groups, bindings, live tabs). |
| `ext.dispose()` | Remove every contribution of this extension. |

API-level helpers: `api.extensions()` (active extensions), `api.execute(...)`, `api.getWindowIds()`, `api.getSnapshot(windowId)`.

### Lifecycle and isolation rules

- Extension ids are unique among active extensions; reusing an id after `dispose()` is allowed.
- A disposed extension throws if you call registration methods again.
- Command/menu/slot ids must be globally unique within their kind (use a prefix, e.g. `myPlugin.*`). The registry enforces this and throws on duplicates.
- FTL: use an existing message id or a plain label. To localise, ship FTL messages prefixed `grouptab-<extensionId>-` as documented in `docs/03-extension-model.md`.
- Third-party slots must not rely on undocumented internal services. `ext.getSnapshot()` and `ext.execute()` are the supported data/mutation paths.
- An extension cannot register while Group Tab is shutting down; wait for the next `api` instance.

### Example plugin

`examples/ai-organizer/` is a complete standalone plugin using only this API (plus `Zotero.Prefs` for its own optional endpoint/key). It registers a palette command and a `hub.panels` slot, reads group snapshots, and applies names via `group.rename`. It is not bundled in the core XPI, has no key, and makes no network request unless the user configures an OpenAI-compatible endpoint and key.

## 2. Group Archive (`group-archive` feature)

- Commands: `group.archive` (`{groupId}`), `group.unarchive` (`{archiveId}`), `group.archiveDelete` (`{archiveId}`).
- Service: `groupArchive` (`GroupArchiveService`) with `list()`, `get(id)`, `count()`.
- Events: `group:beforeArchive` (cancellable; `group-lock` blocks it while locked), `group:archived`, `group:unarchived`, `group:archiveDeleted`.
- Storage: `state.ext["group-archive"]` (`{ items: ArchivedGroup[] }`).
- Archiving saves the group metadata and member descriptors, closes its live tabs, removes its bindings and removes it from the active group list. It does **not** emit `group:deleted`, so data keyed by group id (group-notes, collection-sync) stays and reattaches when the group is restored with its original id.
- Restore creates the group with its original id (unless that id is already in use), reopens reader/note members in the background and rebinds them; unavailable items are counted. Deleting permanently removes the archive record and emits `group:deleted` so linked feature data is cleaned.
- UI: group context menu item *Archive group*; **Archive** tab in the tools hub (restore / delete permanently with confirmation).

## 3. Workspace directory sync (`workspace-sync` feature)

The first M4 sync transport is a user-chosen directory; WebDAV or a hosted service is intentionally not built in.

- Set a folder via the tools hub **Workspace sync** tab → *Set folder…* or the `sync.configure` command. Both devices must point at the same folder (e.g. a synced Dropbox/OneDrive/Nextcloud directory).
- The shared file is `workspace-sync.json` in that folder (`kind: "grouptab-workspace-sync"`, `formatVersion: 1`). It holds a map of workspaces with a per-workspace `rev`, a content `hash`, and revisioned tombstones for deletions.
- The merge is three-way against the last-synced fingerprints stored in `state.ext["workspace-sync"].base`:
  - only local changed → push (rev + 1);
  - only remote changed → pull;
  - both changed differently → **conflict**, neither side overwritten;
  - local deletion + unchanged remote → tombstone pushed; remote deletion + unchanged local → deleted locally;
  - deletions colliding with edits become conflicts.
- Conflicts appear in the hub panel with *Keep local* / *Use remote* (and *Keep both* for both-modified, which keeps the local workspace and saves the remote version as a local conflict copy). Commands: `sync.now`, `sync.configure`, `sync.resolveConflict` (`{workspaceId, choice: "local"|"remote"|"both"}`).
- Events: `workspace-sync:completed`, `workspace-sync:resolved`. Service: `workspaceSync`.
- Writes are a direct file replace; run sync when no other device is writing. The conflict detector prevents silent overwrites on the next sync.
- Only saved **workspaces** are synced (not live tab bindings or group state). Sync folder changes reset the base.

## 4. Open windows (features should grow through these)

- Kernel: `registry` (commands / menus / slots / settingsSections), `eventBus`, `serviceContainer`, `stateStore` namespaces.
- UI: `hub.panels`, `tabbar.groupChip.after`, `panel.group.after`, `statusbar.items`, `prefs.sections` slots; runtime menus via `ContextMenuController.openActions`; text/choice modals via `ui/modal`.
- Feature services: `groups`, `collapse`, `workspaces`, `groupArchive`, `workspaceSync`, `palette`, `ui`, `publicApi`.
- Archive & onboarding windows: `group.archiveNote` (`{archiveId, note}`), `groupArchive.open` (palette), the `help-onboarding` feature (`help.openGuide`, `help.showWelcome`, `hub.panels` guide slot), `group:archiveNoteUpdated`; read-only shared workspaces via `workspace.exportShared` / `workspace.importShared` and events `workspace:shared_exported` / `workspace:shared_imported`.
- Events: `group:beforeArchive` / `group:archived` / `group:unarchived` / `group:archiveNoteUpdated`, `workspace-sync:completed` / `workspace-sync:resolved`, plus the existing `group:*`, `tab:*`, `command:executed` and `app:ready` hooks.
- Third-party growth is through `Zotero.GroupTab.api` only.

## 5. Supported Zotero versions and remaining scope

- **Supported and tested: Zotero 9.x / 10.x only** (9.0.3 and 10.0.11; `strict_min_version: "9.0"`, `strict_max_version: "10.0.*"`). Capability probes (`MenuManager`, FTL, native tab hiding, undo-close) remain, and features skip native-only surfaces when a capability is absent.
- **Zotero 7 is explicitly out of scope** (user decision, 2026-12-22). No legacy menu / old FTL / tab-capability compatibility layer is planned; do not file Zotero 7 issues.
- **Read-only shared workspaces**: `workspace.exportShared` writes a JSON package with `kind: "grouptab-shared-workspace"`, `formatVersion: 1`, `readOnly: true`; `workspace.importShared` (and generic import of such a package) creates a workspace marked read-only. Read-only workspaces can be opened, exported and deleted locally, but update-from-window and rename are rejected. The workspaces hub panel has *Export shared* / *Import shared* buttons and a *Read-only* badge.
- **Archive enhancements**: optional archive notes (`group.archiveNote`), archive search by group name / member title / note, and the `groupArchive.open` palette command.
- **Guide & onboarding**: the `help-onboarding` feature shows a welcome dialog once per profile (skipped during the smoke self-test), adds a **Guide** tab to the tools hub with basics, shortcuts and tool links, and exposes `help.openGuide` / `help.showWelcome`.
- Hosted link sharing is out of scope (would be a separate server project).

## 6. Versioning

`Zotero.GroupTab.api.apiVersion` is `1`. Additive methods keep the version; removing or changing the meaning of a documented method/field bumps it. The core version is independent (currently 0.3.2).
