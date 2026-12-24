<div align="center">
  <img src="docs/assets/icon.png" width="96" height="96" alt="Group Tab icon">
  <h1>Group Tab for Zotero</h1>
  <p><strong>Tab groups and research workspaces for Zotero.</strong><br>
  Organize PDFs, notes, and library views by project. Collapse them into a single pill. Save the whole research context and come back to it later.</p>
  <p>
    <a href="https://github.com/Michael-Jinrong-Luo/ZoteroGroupTab/releases/latest"><img src="https://img.shields.io/github/v/release/Michael-Jinrong-Luo/ZoteroGroupTab?style=flat-square&label=release&color=3b73d9&logo=github" alt="Latest release"></a>
    <img src="https://img.shields.io/badge/Zotero-9%20%2F%2010-1f9388?style=flat-square&logo=zotero&logoColor=white" alt="Supports Zotero 9.x and 10.0.x">
    <a href="LICENSE"><img src="https://img.shields.io/github/license/Michael-Jinrong-Luo/ZoteroGroupTab?style=flat-square&color=d97a2b" alt="License: GPL-3.0"></a>
    <img src="https://img.shields.io/badge/TypeScript-5.x-3178c6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
    <img src="https://img.shields.io/badge/local--first-data-3f8f4f?style=flat-square" alt="Local-first">
    <a href="https://zotero-chinese.com/en/plugins/Michael-Jinrong-Luo/ZoteroGroupTab"><img src="https://zotero-chinese.com/badges/listed.svg" alt="Listed in Zotero Chinese"></a>
    <a href="README.zh-CN.md"><img src="https://img.shields.io/badge/docs-English%20%7C%20%E4%B8%AD%E6%96%87-3f8f4f?style=flat-square" alt="Documentation languages"></a>
  </p>
  <p>
    <a href="#screenshots">Screenshots</a> ·
    <a href="#installation">Installation</a> ·
    <a href="#feature-tour">Features</a> ·
    <a href="#documentation">Documentation</a> ·
    <a href="README.zh-CN.md">Chinese</a>
  </p>
</div>

---

## Screenshots

![Group Tab workspace in Zotero: colored tab groups, a PDF reader, and the Group Tab sidebar](docs/assets/screenshots/workspace.png)

<p align="center"><sub>A real Zotero window with four color-coded groups, native colored tabs, and the Group Tab sidebar. Screenshots use a synthetic demo library unless noted; the collapsed-group, native-tab selection, and large-preview captures are from a real library.</sub></p>

### Collapsed groups in the menu bar

![Several collapsed groups in the Zotero menu bar with an overflow pill opening the group chooser](docs/assets/screenshots/collapsed-groups.png)

<p align="center"><sub>Collapsed groups leave the tab strip and line up after Help. When space runs out, the <code>⋯ N</code> pill opens a chooser for the hidden groups.</sub></p>

### Live hover previews

![Hover preview showing a live note thumbnail, title, group, and tags](docs/assets/screenshots/hover-preview.png)

<p align="center"><sub>Hover a tab or sidebar row to see a live thumbnail, the full title, group, tags, and reading status — without switching tabs.</sub></p>

### Hold Tab for a large live preview

![Large live preview of a PDF page over Zotero, opened while hovering its tab](docs/assets/screenshots/large-preview.png)

<p align="center"><sub>While the hover preview is showing, hold <strong>Tab</strong> (configurable, e.g. <code>Tab+A</code>) to inspect the current PDF page or note at large size — no tab switch needed. Release to return to the small preview.</sub></p>

### Ctrl/Shift multi-select on Zotero's native tab bar

![Ctrl/Shift multi-select on the native Zotero tab bar with the selection action bar open](docs/assets/screenshots/multi-select.png)

<p align="center"><sub>Works on Zotero's <strong>native tab bar</strong>, not only the Group Tab sidebar. Selected native tabs are outlined, and the action bar can add them to a group, create a new group, remove them from groups, or close them together.</sub></p>

![Native Zotero tabs selected with blue outlines while a hover preview is open](docs/assets/screenshots/native-tab-multiselect.png)

<p align="center"><sub>Ctrl/Cmd+click toggles individual native tabs; Shift+click selects a contiguous range. Hover previews keep working while you build a selection.</sub></p>

### One hub for workspaces and research tools

![Group Tab tools hub with the Workspaces panel open](docs/assets/screenshots/tools-hub.png)

<p align="center"><sub>Save and restore workspaces, manage read-only shared workspaces, and reach reading queue, rules, archive, recovery, diagnostics, and more from one tools hub.</sub></p>

### Settings inside Zotero

![Group Tab settings pane in Zotero Settings](docs/assets/screenshots/settings.png)

<p align="center"><sub>All configuration lives in <strong>Zotero Settings → Group Tab</strong>: sidebar layout, hover previews and the large-preview shortcut, and per-module switches.</sub></p>

---

## Why Group Tab?

Zotero already keeps your PDFs, notes, and library views one tab away from each other. Group Tab adds the missing layer: **projects**.

- **Group related tabs** by paper, chapter, course, or research question.
- **Collapse a group** into one pill and bring it back with a single click.
- **See what a tab contains** before opening it — hover for a live thumbnail, then hold Tab for a large live view.
- **Select several native tabs at once** with Ctrl/Cmd and Shift, then group or close them together.
- **Save an entire working context** as a workspace and restore it later.
- **Let rules and collections keep new tabs organized** while you read.

It is local-first, does not duplicate tab content, and never writes to `zotero.sqlite`.

## Feature tour

### Tabs and groups

- Create, rename, recolor, reorder, lock, collapse, focus, close, archive, and restore groups.
- Native Zotero tabs are painted with their group color; group pills live in the tab strip or, when collapsed, in the menu bar after **Help**.
- Collapse modes: `auto` (default), `native`, `panel`, and `off`. If native hiding is unavailable, Group Tab degrades to panel-only collapse.
- **Alt + click** a collapsed group to expand only that group and collapse the others. The collapsed-group **⋯ N** chooser also supports right-click for group actions and **Alt + click** to solo-expand an entry.
- **Ctrl/Cmd+click** toggles a native tab in the multi-selection; **Shift+click** selects a range. The selection bar offers **Add to group**, **New group**, **Remove**, and **Close**. The sidebar supports the same selection model.
- The native tab context menu gains **Add to group**, **New group from this tab**, **Remove from group**, **Collapse / Expand group**, **Focus group**, and **Close selected tabs** — including for multi-selections.
- Undo for closing groups and deleting groups, plus reconciliation of tab bindings after restart.

### Reading and research

- **Live hover previews** show a real-time thumbnail of the tab content (reader or note) with full title, authors/year/publication, tags, group, and reading status. The preview is toggleable and hides Zotero's duplicate tooltip. While it is showing, hold **Tab** (configurable, e.g. `Tab+A`, in **Settings → Group Tab → General → Large preview shortcut**) to open a large, clear live preview of the current PDF page or note view — without switching tabs or opening the tab. Release to return to the small preview and free the large bitmap. Blank captures are retried (including background/woken reader tabs) instead of showing an empty thumbnail.
- **Vertical-tab sidebar** with collapsible group cards, search, drag-to-group, drag-to-reorder, ungrouped and pinned sections, reading-status dots, and per-group progress.
- **Reading queue** tracks *to read → reading → done* per item across tabs and workspaces, with per-group progress and a **Next unread** jump.
- **Project notes** bind a Zotero note to a group as its working home; deleting the group only removes the binding.
- **Collection sync** links groups to Zotero collections. Matching items join the group automatically; writing a group back to a collection asks for confirmation first and rolls back on failure.
- **Focus mode** shows only the focused group's tabs plus pinned tabs.
- **Batch open** selected items or a collection as tabs in a new group, with confirmation above a threshold (default 20).
- **Duplicate-tab detection** can keep one, move duplicates together, or keep all.

### Workspaces, history, and safety

- Save the current window's groups as a **workspace**; reopen it with replace/append mode, a pre-open snapshot, and a missing-item summary.
- Update, rename, delete, export, and import workspaces as JSON.
- Export and import **read-only shared workspaces**; read-only packages keep their badge and cannot be updated from the window.
- Optional **directory workspace sync** uses a folder you already sync (Dropbox, OneDrive, Nextcloud, etc.) with three-way merge, revisioned tombstones, and explicit conflict choices. No hosted account or service is required.
- **Recovery center** keeps manual, automatic, pre-open, pre-restore, and shutdown snapshots, detects crash markers, and restores closed/deleted groups and opened workspaces.
- **Archive** stores groups with their metadata and member descriptors, supports notes and search, and restores them with their original id and project-note/collection links.
- Group **lock** protects a group from close, delete, bind/unbind, and sort operations. All data lives in a local JSON state file with atomic writes, backups, and migrations.

### Find, automate, and extend

- **Command palette** (`Ctrl/Cmd+K`) searches tabs, groups, commands, and workspaces.
- **Group hotkeys**: `Alt+1…9` to jump to a group and `Ctrl+Shift+←/→` to cycle groups; both can be toggled in settings.
- **Rules** use 10 condition fields, 11 operators, all/any groups, nested groups, and per-condition negation. Rules can auto-assign matching new tabs or only suggest assignments.
- **Organize wizard** previews rule suggestions for ungrouped tabs and lets you apply selected or all suggestions.
- **Sort** a group by title, year, date added, or reading status.
- **Public extension API** (`Zotero.GroupTab.api`, version 1): scoped commands, menus, slots, palette providers, settings sections, and events. See the [API guide](docs/m4-public-api.md) and the [AI organizer example](examples/ai-organizer/README.md).
- **Diagnostics** export environment, capabilities, state summary, module status, and recent logs/audit entries. Runtime logs are NDJSON with rotation and redaction; audit logs record user-visible operations.

### Designed for Zotero

- English and Simplified Chinese UI.
- Theme-aware styling that follows Zotero's light/dark theme.
- Settings pane, tools hub, and onboarding guide built into Zotero's existing windows.
- No bundled network service, telemetry, or AI key. The optional AI organizer is a separate example plugin and only contacts an endpoint you configure.

## Installation

**Requirements:** Zotero **9.x** or **10.0.x**. Zotero 7 is not supported.

1. Download the latest `grouptab-*.xpi` from [GitHub Releases](https://github.com/Michael-Jinrong-Luo/ZoteroGroupTab/releases/latest).
2. In Zotero, open **Tools → Plugins**.
3. Click the gear icon and choose **Install Plugin From File…** (the wording may differ slightly between Zotero builds).
4. Select the downloaded `.xpi` and confirm.
5. Restart Zotero when prompted. If an upgrade does not take effect, fully quit and reopen Zotero.

To upgrade, install the new `.xpi` over the existing Group Tab plugin and restart. To uninstall, remove Group Tab from the Plugins window.

## Quick start

1. Open a few PDFs or notes in Zotero.
2. Right-click a native tab and choose **New group from this tab**, or drag tabs onto a group in the sidebar.
3. Click a group pill or a sidebar group header to collapse or expand it. Hold **Alt** while clicking to expand only that group.
4. **Ctrl/Cmd+click** individual native tabs, or **Shift+click** a range. Use the action bar to create a group, add the selection to a group, remove it, or close it.
5. Hover a tab to preview it; while the preview is visible, hold **Tab** for a large live view of the current content without opening the tab (the shortcut is configurable). Open the tools hub from the Group Tab sidebar header to save a workspace, check the reading queue, create rules, or recover a snapshot.

## Compatibility and data

| Item | Details |
| --- | --- |
| Zotero versions | 9.x and 10.0.x; tested on 9.0.3 and 10.0.11 |
| Zotero 7 | Not supported |
| UI languages | English, Simplified Chinese |
| Storage | Local JSON state in the Zotero data directory; never writes to `zotero.sqlite` |
| Sync | JSON import/export, read-only shared packages, optional directory sync; no hosted sync |
| License | GPL-3.0 |

Current release: **v0.4.0** (December 2026). The M4 feature set is complete; current work focuses on polish, compatibility, and real-world testing. See the [changelog](CHANGELOG.md).

## Documentation

| Document | What it covers |
| --- | --- |
| [Product plan](docs/01-product-plan.md) | Positioning, comparison with Chrome Tab Groups, feature map, MVP boundary |
| [Architecture](docs/02-architecture.md) | Layers, module layout, data model, Zotero adapters, persistence, logging, testing |
| [Extension model](docs/03-extension-model.md) | Feature contracts, contribution points, UI slots, event hooks, adding a feature |
| [Roadmap and decisions](docs/04-roadmap-and-decisions.md) | Milestones, acceptance criteria, ADRs, open decisions |
| [Public API](docs/m4-public-api.md) | `Zotero.GroupTab.api`, shared workspaces, archive, directory sync, compatibility notes |
| [Changelog](CHANGELOG.md) | User-facing changes and release notes |
| [Chinese README](README.zh-CN.md) | Chinese overview and installation guide |

## Development

```bash
npm install
npm run check   # typecheck + unit tests + build
npm run pack    # build the XPI into dist/
```

The source lives in `src/`, the Zotero plugin scaffold in `addon/`, and unit tests in `tests/`. The extension API is documented in [docs/m4-public-api.md](docs/m4-public-api.md).

## Contributing

Issues and pull requests are welcome. When reporting a bug, please include:

- Zotero version and operating system
- steps to reproduce
- what you expected and what happened
- a diagnostics export from **Group Tab → Diagnostics**, if possible

For larger changes, opening an issue first is the best way to align on scope.

## License

[GPL-3.0](LICENSE). You may use, modify, and distribute Group Tab under the terms of the GNU General Public License v3.0.

<div align="center"><sub>Built for people who read a lot of tabs.</sub></div>
