import type {
  FeatureStorage,
  L10n,
} from "../../kernel/contracts";
import type { Disposable } from "../../kernel/contracts";
import type {
  Group,
  StateFile,
  TabDescriptor,
  TabId,
  WindowId,
} from "../../core/domain/types";
import type { ItemPort, TabPort } from "../../core/ports";
import type { ScopedLogger } from "../../kernel/logger";
import type { StateStore } from "../../kernel/state-store";
import type { GroupsService } from "../groups-core/types";

export type SnapshotKind =
  | "manual"
  | "auto"
  | "pre-open"
  | "pre-restore"
  | "shutdown"
  | "migration";

export const SNAPSHOT_KINDS: readonly SnapshotKind[] = [
  "manual",
  "auto",
  "pre-open",
  "pre-restore",
  "shutdown",
  "migration",
];

export function isSnapshotKind(value: unknown): value is SnapshotKind {
  return typeof value === "string" && (SNAPSHOT_KINDS as readonly string[]).includes(value);
}

export interface SnapshotMeta {
  id: string;
  kind: SnapshotKind;
  createdAt: number;
  label?: string;
  file?: string;
  revision: number;
  groups: number;
  bindings: number;
  windows: number;
}

export interface HistoryTabEntry {
  descriptor: TabDescriptor;
  order: number;
  windowId?: WindowId;
}

export type HistoryEntry =
  | {
      id: string;
      kind: "group-close";
      at: number;
      windowId: WindowId;
      group: Group;
      entries: HistoryTabEntry[];
    }
  | {
      id: string;
      kind: "group-delete";
      at: number;
      group: Group;
      entries: HistoryTabEntry[];
    }
  | {
      id: string;
      kind: "workspace-open";
      at: number;
      windowId: WindowId;
      workspaceId: string;
      workspaceName: string;
      mode: "replace" | "append";
    };

export interface RecoveryData {
  snapshots: SnapshotMeta[];
  history: HistoryEntry[];
  crash?: { at: number };
}

export const DEFAULT_RECOVERY_DATA: RecoveryData = {
  snapshots: [],
  history: [],
};

export const HISTORY_LIMIT = 40;

export interface SnapshotRestoreResult {
  groups: number;
  bindings: number;
  opened: number;
  missing: number;
}

export interface HistoryRestoreResult {
  kind: HistoryEntry["kind"];
  restored: number;
  missing: number;
}

export interface SnapshotService {
  capture(kind: SnapshotKind, label?: string): Promise<SnapshotMeta | null>;
  list(): SnapshotMeta[];
  read(id: string): Promise<StateFile | null>;
  restore(id: string): Promise<SnapshotRestoreResult>;
  remove(id: string): Promise<boolean>;
  subscribe(listener: () => void): Disposable;
}

export interface RecoveryServiceOptions {
  storage: FeatureStorage<RecoveryData>;
  stateStore: StateStore;
  groups: GroupsService;
  tabPort: TabPort;
  itemPort: ItemPort;
  logger: ScopedLogger;
  l10n: L10n;
  limit: () => number;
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

function summarizeState(state: StateFile): {
  revision: number;
  groups: number;
  bindings: number;
  windows: number;
} {
  const groups = Object.keys(state.core.groups).length;
  let bindings = 0;
  let windows = 0;
  for (const byTab of Object.values(state.core.bindings)) {
    let count = 0;
    for (const binding of Object.values(byTab)) {
      if (!binding.orphaned) {
        count += 1;
      }
    }
    if (count > 0) {
      windows += 1;
      bindings += count;
    }
  }
  return { revision: state.revision, groups, bindings, windows };
}

/**
 * Snapshots + recovery history owned by the `recovery-center` feature.
 *
 * Snapshots are full state files written through StateStore.snapshot (so the
 * path is managed by the persistence adapter) and indexed in
 * `ext['recovery-center']`. History records closed/deleted groups and opened
 * workspaces for selective restore. Restoring a snapshot replaces only
 * `core` (groups, bindings, ui) so feature data (workspaces, reading queue)
 * is never rolled back by accident.
 */
export class RecoveryService implements SnapshotService {
  private readonly storage: FeatureStorage<RecoveryData>;
  private readonly stateStore: StateStore;
  private readonly groups: GroupsService;
  private readonly tabPort: TabPort;
  private readonly itemPort: ItemPort;
  private readonly logger: ScopedLogger;
  private readonly l10n: L10n;
  private readonly limit: () => number;
  private readonly now: () => number;
  private readonly newId: (prefix: string) => string;
  private readonly listeners = new Set<() => void>();
  private readonly memory = new Map<string, StateFile>();

  constructor(options: RecoveryServiceOptions) {
    this.storage = options.storage;
    this.stateStore = options.stateStore;
    this.groups = options.groups;
    this.tabPort = options.tabPort;
    this.itemPort = options.itemPort;
    this.logger = options.logger;
    this.l10n = options.l10n;
    this.limit = options.limit;
    this.now = options.now ?? (() => Date.now());
    this.newId = options.newId ?? defaultNewId;
  }

  subscribe(listener: () => void): Disposable {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  hasCrash(): boolean {
    return Boolean(this.storage.get().crash);
  }

  list(): SnapshotMeta[] {
    return this.storage
      .get()
      .snapshots.slice()
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async capture(kind: SnapshotKind, label?: string): Promise<SnapshotMeta | null> {
    try {
      const state = this.stateStore.getSnapshot();
      const summary = summarizeState(state);
      const createdAt = this.now();
      const id = this.newId("snap");
      let file: string | undefined;
      try {
        const path = await this.stateStore.snapshot(kind, id);
        if (path) {
          file = path;
        }
      } catch (error) {
        this.logger.warn("recovery.snapshot_file_failed", "Snapshot file could not be written", {
          kind,
          error: String(error),
        });
      }
      this.memory.set(id, state);
      const meta: SnapshotMeta = {
        id,
        kind,
        createdAt,
        ...(label ? { label } : {}),
        ...(file ? { file } : {}),
        ...summary,
      };
      const removed: SnapshotMeta[] = [];
      await this.storage.update((draft) => {
        draft.snapshots.unshift(meta);
        const max = Math.max(1, Math.round(this.limit()));
        while (draft.snapshots.length > max) {
          const dropped = draft.snapshots.pop();
          if (dropped) {
            removed.push(dropped);
          }
        }
      });
      for (const dropped of removed) {
        this.memory.delete(dropped.id);
        void this.deleteFile(dropped.file);
      }
      this.logger.info("recovery.snapshot", "Snapshot captured", {
        id,
        kind,
        groups: summary.groups,
        bindings: summary.bindings,
        hasFile: Boolean(file),
        pruned: removed.length,
      });
      this.notify();
      return meta;
    } catch (error) {
      this.logger.error("recovery.snapshot_failed", "Snapshot failed", {
        kind,
        error: String(error),
      });
      return null;
    }
  }

  async read(id: string): Promise<StateFile | null> {
    const cached = this.memory.get(id);
    if (cached) {
      return clone(cached);
    }
    const meta = this.list().find((item) => item.id === id);
    if (!meta?.file || typeof IOUtils === "undefined") {
      return null;
    }
    try {
      if (!(await IOUtils.exists(meta.file))) {
        return null;
      }
      const parsed = JSON.parse(await IOUtils.readUTF8(meta.file));
      if (!parsed || typeof parsed !== "object" || !parsed.core?.groups || !parsed.core?.bindings) {
        return null;
      }
      const state = parsed as StateFile;
      this.memory.set(id, state);
      return clone(state);
    } catch (error) {
      this.logger.warn("recovery.read_failed", "Snapshot file could not be read", {
        id,
        error: String(error),
      });
      return null;
    }
  }

  async restore(id: string): Promise<SnapshotRestoreResult> {
    const meta = this.list().find((item) => item.id === id);
    if (!meta) {
      throw new Error("Snapshot not found");
    }
    const data = await this.read(id);
    if (!data) {
      throw new Error("Snapshot data is unavailable");
    }
    await this.capture("pre-restore", `before ${meta.id}`);
    const snapshotCore = clone(data.core);
    const resolved: StateFile["core"]["bindings"] = {};
    let opened = 0;
    let missing = 0;
    let bindingsCount = 0;

    for (const [windowId, byTab] of Object.entries(snapshotCore.bindings)) {
      if (!this.tabPort.getWindow(windowId)) {
        missing += Object.keys(byTab).length;
        continue;
      }
      const liveById = new Map(this.tabPort.listTabs(windowId).map((tab) => [tab.tabId, tab]));
      const nextByTab: Record<string, StateFile["core"]["bindings"][string][string]> = {};
      for (const binding of Object.values(byTab)) {
        if (!snapshotCore.groups[binding.groupId]) {
          continue;
        }
        let tabId: TabId = binding.tabId;
        let liveTab = liveById.get(tabId);
        const descriptor = binding.descriptor;
        if (
          (!liveTab || liveTab.pinned) &&
          (descriptor.kind === "reader" || descriptor.kind === "note") &&
          descriptor.itemID !== undefined &&
          this.itemPort.exists(descriptor.itemID)
        ) {
          const reopened = await this.tabPort.openTab(windowId, {
            kind: descriptor.kind,
            itemID: descriptor.itemID,
            title: descriptor.title,
          });
          if (reopened) {
            tabId = reopened;
            opened += 1;
            liveTab = this.tabPort.listTabs(windowId).find((tab) => tab.tabId === reopened);
          }
        }
        if (!liveTab || liveTab.pinned) {
          missing += 1;
          continue;
        }
        const liveDescriptor: TabDescriptor = {
          kind: liveTab.kind,
          title: liveTab.title || descriptor.title,
        };
        if (liveTab.itemID !== undefined) {
          liveDescriptor.itemID = liveTab.itemID;
        }
        nextByTab[tabId] = {
          windowId,
          tabId,
          groupId: binding.groupId,
          order: binding.order,
          descriptor: liveDescriptor,
          boundAt: binding.boundAt,
        };
        bindingsCount += 1;
      }
      if (Object.keys(nextByTab).length) {
        resolved[windowId] = nextByTab;
      }
    }

    this.stateStore.mutate((draft) => {
      draft.core.groups = snapshotCore.groups;
      draft.core.ui = snapshotCore.ui;
      draft.core.bindings = resolved;
    });

    for (const ref of this.tabPort.listWindows()) {
      const byTab = resolved[ref.windowId] ?? {};
      for (const tab of this.tabPort.listTabs(ref.windowId)) {
        if (tab.pinned) {
          continue;
        }
        const binding = byTab[tab.tabId];
        const nextGroupId = binding?.groupId ?? null;
        const nextOrder = binding?.order ?? -1;
        if ((tab.hint?.groupId ?? null) !== nextGroupId || (tab.hint?.order ?? -1) !== nextOrder) {
          this.tabPort.setGroupHint(
            ref.windowId,
            tab.tabId,
            binding ? { groupId: binding.groupId, order: binding.order, v: 1 } : null,
          );
        }
      }
    }

    await this.storage.update((draft) => {
      delete draft.crash;
    });

    const result: SnapshotRestoreResult = {
      groups: Object.keys(snapshotCore.groups).length,
      bindings: bindingsCount,
      opened,
      missing,
    };
    this.logger.info("recovery.restored", "Snapshot restored", {
      snapshotId: id,
      kind: meta.kind,
      ...result,
    });
    this.notify();
    return result;
  }

  async remove(id: string): Promise<boolean> {
    let removed: SnapshotMeta | undefined;
    await this.storage.update((draft) => {
      const index = draft.snapshots.findIndex((item) => item.id === id);
      if (index !== -1) {
        removed = draft.snapshots.splice(index, 1)[0];
      }
    });
    if (!removed) {
      return false;
    }
    this.memory.delete(id);
    await this.deleteFile(removed.file);
    this.logger.info("recovery.snapshot_removed", "Snapshot removed", { snapshotId: id });
    this.notify();
    return true;
  }

  // --------------------------------------------------------------- history

  listHistory(): HistoryEntry[] {
    return this.storage.get().history.slice();
  }

  async pushHistory(entry: HistoryEntry): Promise<void> {
    await this.storage.update((draft) => {
      draft.history.unshift(entry);
      if (draft.history.length > HISTORY_LIMIT) {
        draft.history.splice(HISTORY_LIMIT);
      }
    });
    this.notify();
  }

  recordGroupClose(windowId: WindowId, groupId: string): void {
    try {
      const group = this.groups.getGroup(groupId);
      const view = this.groups.getGroupView(windowId, groupId);
      if (!group || !view || !view.members.length) {
        return;
      }
      const entries: HistoryTabEntry[] = view.members.map((member) => ({
        windowId,
        descriptor: clone(member.descriptor),
        order: member.order,
      }));
      const entry: HistoryEntry = {
        id: this.newId("hist"),
        kind: "group-close",
        at: this.now(),
        windowId,
        group,
        entries,
      };
      void this.pushHistory(entry).then(() => {
        this.logger.info("recovery.history_recorded", "Recorded closed group", {
          entryId: entry.id,
          groupId,
          windowId,
          tabs: entries.length,
        });
      });
    } catch (error) {
      this.logger.warn("recovery.history_record_failed", String(error));
    }
  }

  recordGroupDelete(groupId: string): void {
    try {
      const group = this.groups.getGroup(groupId);
      if (!group) {
        return;
      }
      const entries: HistoryTabEntry[] = [];
      const state = this.stateStore.peek();
      for (const [windowId, byTab] of Object.entries(state.core.bindings)) {
        for (const binding of Object.values(byTab)) {
          if (binding.groupId === groupId && !binding.orphaned) {
            entries.push({
              windowId,
              descriptor: clone(binding.descriptor),
              order: binding.order,
            });
          }
        }
      }
      const entry: HistoryEntry = {
        id: this.newId("hist"),
        kind: "group-delete",
        at: this.now(),
        group,
        entries,
      };
      void this.pushHistory(entry).then(() => {
        this.logger.info("recovery.history_recorded", "Recorded deleted group", {
          entryId: entry.id,
          groupId,
          tabs: entries.length,
        });
      });
    } catch (error) {
      this.logger.warn("recovery.history_record_failed", String(error));
    }
  }

  recordWorkspaceOpen(payload: {
    workspaceId: string;
    workspaceName: string;
    windowId: string;
    mode: "replace" | "append";
  }): void {
    if (!payload.workspaceId || !payload.windowId) {
      return;
    }
    const entry: HistoryEntry = {
      id: this.newId("hist"),
      kind: "workspace-open",
      at: this.now(),
      windowId: payload.windowId,
      workspaceId: payload.workspaceId,
      workspaceName: payload.workspaceName,
      mode: payload.mode,
    };
    void this.pushHistory(entry);
  }

  async restoreHistory(entryId: string): Promise<HistoryRestoreResult> {
    const entry = this.listHistory().find((item) => item.id === entryId);
    if (!entry) {
      throw new Error("History entry not found");
    }
    if (entry.kind === "workspace-open") {
      throw new Error("Workspace history is restored by the workspaces module");
    }
    let group = this.groups.getGroup(entry.group.id);
    if (!group) {
      group = await this.groups.createGroup({
        name: entry.group.name,
        color: entry.group.color,
        ...(entry.group.icon ? { icon: entry.group.icon } : {}),
        ...(entry.group.description ? { description: entry.group.description } : {}),
        bindActive: false,
      });
    }
    let restored = 0;
    let missing = 0;
    for (const item of entry.entries) {
      const windowId = item.windowId ?? ("windowId" in entry ? entry.windowId : undefined);
      const descriptor = item.descriptor;
      if (
        !windowId ||
        !this.tabPort.getWindow(windowId) ||
        descriptor.kind === "library" ||
        descriptor.itemID === undefined ||
        !this.itemPort.exists(descriptor.itemID)
      ) {
        missing += 1;
        continue;
      }
      const tabId = await this.tabPort.openTab(windowId, {
        kind: descriptor.kind,
        itemID: descriptor.itemID,
        title: descriptor.title,
      });
      if (!tabId) {
        missing += 1;
        continue;
      }
      try {
        await this.groups.bindTab(windowId, tabId, group.id);
        restored += 1;
      } catch (error) {
        this.logger.warn("recovery.rebind_failed", "Could not bind restored tab", {
          entryId,
          tabId,
          error: String(error),
        });
        missing += 1;
      }
    }
    const result: HistoryRestoreResult = { kind: entry.kind, restored, missing };
    this.logger.info("recovery.history_restored", "History entry restored", {
      entryId,
      groupId: group.id,
      ...result,
    });
    this.notify();
    return result;
  }

  async removeHistory(entryId: string): Promise<boolean> {
    let removed = false;
    await this.storage.update((draft) => {
      const index = draft.history.findIndex((item) => item.id === entryId);
      if (index !== -1) {
        draft.history.splice(index, 1);
        removed = true;
      }
    });
    if (removed) {
      this.logger.info("recovery.history_removed", "History entry removed", { entryId });
      this.notify();
    }
    return removed;
  }

  async clearHistory(): Promise<void> {
    await this.storage.update((draft) => {
      draft.history = [];
    });
    this.logger.info("recovery.history_cleared", "Recovery history cleared");
    this.notify();
  }

  async setCrash(at: number | undefined): Promise<void> {
    await this.storage.update((draft) => {
      if (at === undefined) {
        delete draft.crash;
      } else {
        draft.crash = { at };
      }
    });
  }

  // ---------------------------------------------------------------- private

  private async deleteFile(file: string | undefined): Promise<void> {
    if (!file || typeof IOUtils === "undefined") {
      return;
    }
    try {
      await IOUtils.remove(file, { ignoreAbsent: true });
    } catch {
      // Best-effort cleanup.
    }
  }

  private notify(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        this.logger.warn("recovery.listener_failed", String(error));
      }
    }
  }
}
