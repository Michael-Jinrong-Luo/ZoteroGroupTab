import {
  isGroupColor,
  type GroupColorToken,
  type TabDescriptor,
  type TabKind,
  type WindowId,
} from "../../core/domain/types";
import type { ItemPort, TabPort } from "../../core/ports";
import type { FeatureStorage, L10n } from "../../kernel/contracts";
import { CommandCancelledError } from "../../kernel/errors";
import type { ScopedLogger } from "../../kernel/logger";
import type { GroupsService } from "../groups-core/types";
import type { SnapshotService } from "../recovery-center/service";

export interface WorkspaceTab {
  kind: TabKind;
  itemID?: number;
  title: string;
  order: number;
}

export interface WorkspaceGroup {
  name: string;
  color: GroupColorToken;
  icon?: string;
  description?: string;
  collapsed: boolean;
  locked: boolean;
  order: number;
  tabs: WorkspaceTab[];
}

export interface Workspace {
  id: string;
  name: string;
  description?: string;
  /** Imported from a read-only shared package: content cannot be updated or renamed. */
  readOnly?: boolean;
  createdAt: number;
  updatedAt: number;
  groups: WorkspaceGroup[];
}

export interface WorkspacesData {
  items: Workspace[];
}

export const DEFAULT_WORKSPACES_DATA: WorkspacesData = { items: [] };

export interface WorkspaceExportFile {
  kind: "grouptab-workspace";
  formatVersion: 1;
  exportedAt: string;
  workspace: {
    name: string;
    description?: string;
    groups: WorkspaceGroup[];
  };
}

export interface SharedWorkspaceExportFile {
  kind: "grouptab-shared-workspace";
  formatVersion: 1;
  readOnly: true;
  exportedAt: string;
  workspace: {
    name: string;
    description?: string;
    groups: WorkspaceGroup[];
  };
}

export interface OpenWorkspaceResult {
  workspaceId: string;
  workspaceName: string;
  mode: "replace" | "append";
  groups: number;
  opened: number;
  missing: number;
}

export interface WorkspaceServiceOptions {
  storage: FeatureStorage<WorkspacesData>;
  groups: GroupsService;
  tabPort: TabPort;
  itemPort: ItemPort;
  snapshots?: () => SnapshotService | undefined;
  events: { emit(event: string, payload: Record<string, unknown>): Promise<unknown> };
  logger: ScopedLogger;
  l10n: L10n;
  baseDir: string;
  now?: () => number;
  newId?: (prefix: string) => string;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function defaultNewId(prefix: string): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `${prefix}-${crypto.randomUUID()}`;
    }
  } catch {
    // Fall through.
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function workspaceTabCount(workspace: Workspace): number {
  return workspace.groups.reduce((sum, group) => sum + group.tabs.length, 0);
}

function captureFromSnapshot(
  groups: GroupsService,
  windowId: WindowId,
  base: { id: string; name: string; description?: string; createdAt: number; updatedAt: number },
): Workspace | null {
  const snapshot = groups.getWindowSnapshot(windowId);
  const workspaceGroups: WorkspaceGroup[] = [];
  for (const view of snapshot.groups) {
    if (!view.members.length) {
      continue;
    }
    const tabs: WorkspaceTab[] = view.members.map((binding, index) => {
      const descriptor = binding.descriptor;
      const tab: WorkspaceTab = {
        kind: descriptor.kind,
        title: descriptor.title,
        order: index,
      };
      if (descriptor.itemID !== undefined) {
        tab.itemID = descriptor.itemID;
      }
      return tab;
    });
    const group: WorkspaceGroup = {
      name: view.group.name,
      color: view.group.color,
      collapsed: view.group.collapsed,
      locked: Boolean(view.group.locked),
      order: view.group.order,
      tabs,
    };
    if (view.group.icon) {
      group.icon = view.group.icon;
    }
    if (view.group.description) {
      group.description = view.group.description;
    }
    workspaceGroups.push(group);
  }
  if (!workspaceGroups.length) {
    return null;
  }
  workspaceGroups.sort((a, b) => a.order - b.order);
  const workspace: Workspace = {
    ...base,
    groups: workspaceGroups,
  };
  return workspace;
}

/**
 * Validates and normalizes an imported workspace payload. Accepts either the
 * export file wrapper or a bare workspace object.
 */
export function normalizeWorkspace(
  raw: unknown,
  options: { id: string; name?: string; now: number },
): Workspace {
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid workspace payload");
  }
  const source = raw as Record<string, any>;
  const inner =
    source.workspace && typeof source.workspace === "object"
      ? (source.workspace as Record<string, any>)
      : source;
  const rawGroups = Array.isArray(inner.groups) ? inner.groups : [];
  const groups: WorkspaceGroup[] = [];
  let groupOrder = 0;
  for (const rawGroup of rawGroups) {
    if (!rawGroup || typeof rawGroup !== "object") {
      continue;
    }
    const g = rawGroup as Record<string, any>;
    const name = typeof g.name === "string" && g.name.trim() ? g.name.trim() : "";
    if (!name) {
      continue;
    }
    const tabs: WorkspaceTab[] = [];
    let tabOrder = 0;
    for (const rawTab of Array.isArray(g.tabs) ? g.tabs : []) {
      if (!rawTab || typeof rawTab !== "object") {
        continue;
      }
      const t = rawTab as Record<string, any>;
      const kind: TabKind = t.kind === "reader" || t.kind === "note" ? t.kind : "library";
      const tab: WorkspaceTab = {
        kind,
        title: typeof t.title === "string" ? t.title : "",
        order: tabOrder,
      };
      if (typeof t.itemID === "number" && Number.isFinite(t.itemID)) {
        tab.itemID = t.itemID;
      }
      tabs.push(tab);
      tabOrder += 1;
    }
    const group: WorkspaceGroup = {
      name,
      color: isGroupColor(g.color) ? g.color : "blue",
      collapsed: Boolean(g.collapsed),
      locked: Boolean(g.locked),
      order: groupOrder,
      tabs,
    };
    if (typeof g.icon === "string" && g.icon) {
      group.icon = g.icon;
    }
    if (typeof g.description === "string" && g.description) {
      group.description = g.description;
    }
    groups.push(group);
    groupOrder += 1;
  }
  const fallbackName = typeof inner.name === "string" && inner.name.trim() ? inner.name.trim() : "Workspace";
  const workspace: Workspace = {
    id: options.id,
    name: (options.name ?? fallbackName).trim() || fallbackName,
    createdAt: options.now,
    updatedAt: options.now,
    groups,
  };
  if (typeof inner.description === "string" && inner.description) {
    workspace.description = inner.description;
  }
  if (inner.readOnly === true) {
    workspace.readOnly = true;
  }
  return workspace;
}

export class WorkspaceService {
  private readonly storage: FeatureStorage<WorkspacesData>;
  private readonly groups: GroupsService;
  private readonly tabPort: TabPort;
  private readonly itemPort: ItemPort;
  private readonly snapshots?: () => SnapshotService | undefined;
  private readonly events: WorkspaceServiceOptions["events"];
  private readonly logger: ScopedLogger;
  private readonly l10n: L10n;
  private readonly baseDir: string;
  private readonly now: () => number;
  private readonly newId: (prefix: string) => string;

  constructor(options: WorkspaceServiceOptions) {
    this.storage = options.storage;
    this.groups = options.groups;
    this.tabPort = options.tabPort;
    this.itemPort = options.itemPort;
    this.snapshots = options.snapshots;
    this.events = options.events;
    this.logger = options.logger;
    this.l10n = options.l10n;
    this.baseDir = options.baseDir;
    this.now = options.now ?? (() => Date.now());
    this.newId = options.newId ?? defaultNewId;
  }

  list(): Workspace[] {
    return this.storage
      .get()
      .items.slice()
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  get(id: string): Workspace | undefined {
    return this.storage.get().items.find((item) => item.id === id);
  }

  async saveFromWindow(windowId: WindowId, name?: string): Promise<Workspace> {
    const items = this.storage.get().items;
    const now = this.now();
    const finalName =
      (name ?? "").trim() || this.l10n.t("grouptab-workspace-default-name", { n: items.length + 1 });
    const workspace = captureFromSnapshot(this.groups, windowId, {
      id: this.newId("ws"),
      name: finalName,
      createdAt: now,
      updatedAt: now,
    });
    if (!workspace) {
      throw new Error(this.l10n.t("grouptab-workspace-no-groups"));
    }
    await this.storage.update((draft) => {
      draft.items.unshift(workspace);
    });
    this.logger.info("workspace.saved", "Workspace saved", {
      workspaceId: workspace.id,
      groups: workspace.groups.length,
      tabs: workspaceTabCount(workspace),
      windowId,
    });
    await this.events.emit("workspace:saved", { workspaceId: workspace.id, name: workspace.name });
    return workspace;
  }

  async updateFromWindow(id: string, windowId: WindowId): Promise<Workspace> {
    const existing = this.get(id);
    if (!existing) {
      throw new Error("Workspace not found");
    }
    if (existing.readOnly) {
      throw new Error(this.l10n.t("grouptab-workspace-readonly"));
    }
    const now = this.now();
    const updated = captureFromSnapshot(this.groups, windowId, {
      id: existing.id,
      name: existing.name,
      ...(existing.description ? { description: existing.description } : {}),
      createdAt: existing.createdAt,
      updatedAt: now,
    });
    if (!updated) {
      throw new Error(this.l10n.t("grouptab-workspace-no-groups"));
    }
    await this.storage.update((draft) => {
      const index = draft.items.findIndex((item) => item.id === id);
      if (index !== -1) {
        draft.items[index] = updated;
      }
    });
    this.logger.info("workspace.updated", "Workspace updated", {
      workspaceId: id,
      groups: updated.groups.length,
      tabs: workspaceTabCount(updated),
      windowId,
    });
    await this.events.emit("workspace:saved", { workspaceId: id, name: updated.name, updated: true });
    return updated;
  }

  async rename(id: string, name: string): Promise<Workspace> {
    const finalName = name.trim();
    if (!finalName) {
      throw new Error("Workspace name cannot be empty");
    }
    const existing = this.get(id);
    if (!existing) {
      throw new Error("Workspace not found");
    }
    if (existing.readOnly) {
      throw new Error(this.l10n.t("grouptab-workspace-readonly"));
    }
    let updated: Workspace | undefined;
    await this.storage.update((draft) => {
      const workspace = draft.items.find((item) => item.id === id);
      if (!workspace) {
        return;
      }
      workspace.name = finalName;
      workspace.updatedAt = this.now();
      updated = clone(workspace);
    });
    if (!updated) {
      throw new Error("Workspace not found");
    }
    this.logger.info("workspace.renamed", "Workspace renamed", { workspaceId: id });
    return updated;
  }

  async remove(id: string): Promise<boolean> {
    let removed = false;
    await this.storage.update((draft) => {
      const index = draft.items.findIndex((item) => item.id === id);
      if (index !== -1) {
        draft.items.splice(index, 1);
        removed = true;
      }
    });
    if (removed) {
      this.logger.info("workspace.removed", "Workspace removed", { workspaceId: id });
      await this.events.emit("workspace:removed", { workspaceId: id });
    }
    return removed;
  }

  /**
   * Workspace-sync adapter window: insert or replace a workspace while keeping
   * its id (used by the directory sync merge and conflict resolution).
   */
  async putSynced(workspace: Workspace): Promise<void> {
    await this.storage.update((draft) => {
      const index = draft.items.findIndex((item) => item.id === workspace.id);
      if (index === -1) {
        draft.items.push(clone(workspace));
      } else {
        draft.items[index] = clone(workspace);
      }
    });
    await this.events.emit("workspace:synced", { workspaceId: workspace.id });
  }

  /** Workspace-sync adapter window: delete a workspace without user-facing undo. */
  async removeSynced(id: string): Promise<void> {
    let removed = false;
    await this.storage.update((draft) => {
      const index = draft.items.findIndex((item) => item.id === id);
      if (index !== -1) {
        draft.items.splice(index, 1);
        removed = true;
      }
    });
    if (removed) {
      await this.events.emit("workspace:removed", { workspaceId: id, fromSync: true });
    }
  }

  async open(
    id: string,
    windowId: WindowId,
    mode: "replace" | "append",
  ): Promise<OpenWorkspaceResult> {
    const workspace = this.get(id);
    if (!workspace) {
      throw new Error("Workspace not found");
    }
    if (!this.tabPort.getWindow(windowId)) {
      throw new Error(`Window not found: ${windowId}`);
    }
    const snapshotService = this.snapshots?.();
    if (snapshotService) {
      await snapshotService.capture("pre-open", `before opening ${workspace.name}`);
    }

    if (mode === "replace") {
      const snapshot = this.groups.getWindowSnapshot(windowId);
      const activeGroups = snapshot.groups.filter((view) => view.members.length > 0);
      const locked = activeGroups.find((view) => view.group.locked);
      if (locked) {
        throw new CommandCancelledError(this.l10n.t("grouptab-reason-group-locked"));
      }
      for (const view of activeGroups) {
        await this.groups.closeGroup(windowId, view.group.id);
      }
      // Remove groups that were only used by this window and are now empty.
      for (const view of activeGroups) {
        const stillUsed = this.groups
          .listWindows()
          .some((ref) => (this.groups.getWindowSnapshot(ref.windowId).groups.find((g) => g.group.id === view.group.id)?.members.length ?? 0) > 0);
        if (!stillUsed && this.groups.getGroup(view.group.id)) {
          await this.groups.deleteGroup(view.group.id);
        }
      }
    }

    let createdGroups = 0;
    let opened = 0;
    let missing = 0;
    const groupsSorted = workspace.groups.slice().sort((a, b) => a.order - b.order);
    for (const wsGroup of groupsSorted) {
      const created = await this.groups.createGroup({
        name: wsGroup.name,
        color: wsGroup.color,
        ...(wsGroup.icon ? { icon: wsGroup.icon } : {}),
        ...(wsGroup.description ? { description: wsGroup.description } : {}),
        bindActive: false,
      });
      createdGroups += 1;
      if (wsGroup.collapsed) {
        await this.groups.updateGroup(created.id, { collapsed: true });
      }
      const tabs = wsGroup.tabs.slice().sort((a, b) => a.order - b.order);
      for (const tab of tabs) {
        if (
          tab.kind === "library" ||
          tab.itemID === undefined ||
          !this.itemPort.exists(tab.itemID)
        ) {
          missing += 1;
          continue;
        }
        const tabId = await this.tabPort.openTab(windowId, {
          kind: tab.kind,
          itemID: tab.itemID,
          title: tab.title,
        });
        if (!tabId) {
          missing += 1;
          continue;
        }
        try {
          await this.groups.bindTab(windowId, tabId, created.id);
          opened += 1;
        } catch (error) {
          this.logger.warn("workspace.bind_failed", "Could not bind reopened tab", {
            workspaceId: id,
            tabId,
            error: String(error),
          });
          missing += 1;
        }
      }
    }

    const result: OpenWorkspaceResult = {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      mode,
      groups: createdGroups,
      opened,
      missing,
    };
    this.logger.info("workspace.opened", "Workspace opened", { ...result, windowId });
    await this.events.emit("workspace:opened", {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      windowId,
      mode,
      opened,
      missing,
    });
    return result;
  }

  async exportWorkspace(id: string): Promise<string> {
    const workspace = this.get(id);
    if (!workspace) {
      throw new Error("Workspace not found");
    }
    if (typeof IOUtils === "undefined" || typeof PathUtils === "undefined") {
      throw new Error("file access is unavailable");
    }
    const dir = PathUtils.join(this.baseDir, "workspaces");
    await IOUtils.makeDirectory(dir, { createAncestors: true, ignoreExisting: true });
    const safeName = workspace.name.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 40) || "workspace";
    const file = PathUtils.join(dir, `${safeName}-${Date.now()}.json`);
    const payload: WorkspaceExportFile = {
      kind: "grouptab-workspace",
      formatVersion: 1,
      exportedAt: new Date(this.now()).toISOString(),
      workspace: {
        name: workspace.name,
        ...(workspace.description ? { description: workspace.description } : {}),
        groups: workspace.groups,
      },
    };
    await IOUtils.writeUTF8(file, `${JSON.stringify(payload, null, 2)}\n`);
    this.logger.info("workspace.exported", "Workspace exported", {
      workspaceId: id,
      groups: workspace.groups.length,
      tabs: workspaceTabCount(workspace),
    });
    return file;
  }

  async importWorkspace(input: { json?: string; path?: string }): Promise<Workspace> {
    let text = input.json;
    if (!text && input.path) {
      if (typeof IOUtils === "undefined") {
        throw new Error("file access is unavailable");
      }
      text = await IOUtils.readUTF8(input.path);
    }
    if (!text || !text.trim()) {
      throw new Error("empty payload");
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error(`invalid JSON: ${String(error)}`);
    }
    const existing = this.storage.get().items;
    const baseName =
      typeof (parsed as any)?.workspace?.name === "string"
        ? String((parsed as any).workspace.name).trim()
        : typeof (parsed as any)?.name === "string"
          ? String((parsed as any).name).trim()
          : "Workspace";
    let name = baseName || "Workspace";
    let suffix = 2;
    while (existing.some((item) => item.name === name)) {
      name = `${baseName || "Workspace"} (${suffix})`;
      suffix += 1;
    }
    const workspace = normalizeWorkspace(parsed, {
      id: this.newId("ws"),
      name,
      now: this.now(),
    });
    if ((parsed as any)?.kind === "grouptab-shared-workspace") {
      workspace.readOnly = true;
    }
    await this.storage.update((draft) => {
      draft.items.unshift(workspace);
    });
    this.logger.info("workspace.imported", "Workspace imported", {
      workspaceId: workspace.id,
      groups: workspace.groups.length,
      tabs: workspaceTabCount(workspace),
    });
    await this.events.emit("workspace:saved", { workspaceId: workspace.id, name: workspace.name });
    return workspace;
  }

  /**
   * Read-only share package: same workspace content as the normal export, but
   * tagged so importing it creates a workspace whose content cannot be updated
   * or renamed (it can still be opened, exported and deleted locally).
   */
  async exportSharedWorkspace(id: string): Promise<string> {
    const workspace = this.get(id);
    if (!workspace) {
      throw new Error("Workspace not found");
    }
    if (typeof IOUtils === "undefined" || typeof PathUtils === "undefined") {
      throw new Error("file access is unavailable");
    }
    const dir = PathUtils.join(this.baseDir, "workspaces");
    await IOUtils.makeDirectory(dir, { createAncestors: true, ignoreExisting: true });
    const safeName = workspace.name.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 40) || "workspace";
    const file = PathUtils.join(dir, `${safeName}-shared-${Date.now()}.json`);
    const payload: SharedWorkspaceExportFile = {
      kind: "grouptab-shared-workspace",
      formatVersion: 1,
      readOnly: true,
      exportedAt: new Date(this.now()).toISOString(),
      workspace: {
        name: workspace.name,
        ...(workspace.description ? { description: workspace.description } : {}),
        groups: workspace.groups,
      },
    };
    await IOUtils.writeUTF8(file, `${JSON.stringify(payload, null, 2)}\n`);
    this.logger.info("workspace.shared_exported", "Shared workspace exported", {
      workspaceId: id,
      groups: workspace.groups.length,
      tabs: workspaceTabCount(workspace),
    });
    await this.events.emit("workspace:shared_exported", { workspaceId: id, path: file });
    return file;
  }

  async importSharedWorkspace(input: { json?: string; path?: string }): Promise<Workspace> {
    let text = input.json;
    if (!text && input.path) {
      if (typeof IOUtils === "undefined") {
        throw new Error("file access is unavailable");
      }
      text = await IOUtils.readUTF8(input.path);
    }
    if (!text || !text.trim()) {
      throw new Error("empty payload");
    }
    let parsed: any;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error(`invalid JSON: ${String(error)}`);
    }
    if (!parsed || parsed.kind !== "grouptab-shared-workspace") {
      throw new Error("Not a read-only shared workspace file");
    }
    const existing = this.storage.get().items;
    const baseName =
      typeof parsed.workspace?.name === "string" && parsed.workspace.name.trim()
        ? String(parsed.workspace.name).trim()
        : "Shared workspace";
    let name = baseName;
    let suffix = 2;
    while (existing.some((item) => item.name === name)) {
      name = `${baseName} (${suffix})`;
      suffix += 1;
    }
    const workspace = normalizeWorkspace(parsed, {
      id: this.newId("ws"),
      name,
      now: this.now(),
    });
    workspace.readOnly = true;
    await this.storage.update((draft) => {
      draft.items.unshift(workspace);
    });
    this.logger.info("workspace.shared_imported", "Shared workspace imported", {
      workspaceId: workspace.id,
      groups: workspace.groups.length,
      tabs: workspaceTabCount(workspace),
    });
    await this.events.emit("workspace:saved", { workspaceId: workspace.id, name: workspace.name });
    await this.events.emit("workspace:shared_imported", {
      workspaceId: workspace.id,
      name: workspace.name,
    });
    return workspace;
  }
}
