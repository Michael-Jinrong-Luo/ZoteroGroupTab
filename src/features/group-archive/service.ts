import type { ItemPort, TabPort } from "../../core/ports";
import type {
  Group,
  GroupColorToken,
  TabDescriptor,
  TabKind,
  WindowId,
} from "../../core/domain/types";
import type { FeatureStorage } from "../../kernel/contracts";
import { CommandCancelledError } from "../../kernel/errors";
import type { EventBus } from "../../kernel/event-bus";
import type { ScopedLogger } from "../../kernel/logger";
import type { StateStore } from "../../kernel/state-store";
import type { GroupsService } from "../groups-core/types";

export interface ArchivedMember {
  kind: Exclude<TabKind, "library">;
  itemID?: number;
  title: string;
  icon?: string;
  order: number;
  descriptor: TabDescriptor;
}

/**
 * A saved group is self-contained metadata + member descriptors. The original
 * group id is kept so features that store data by group id (group-notes,
 * collection-sync) automatically reattach when the group is restored.
 */
export interface ArchivedGroup {
  id: string;
  group: Group;
  members: ArchivedMember[];
  archivedAt: number;
  sourceWindowId?: WindowId;
  /** Optional note added while archiving (why it was archived, what to revisit...). */
  note?: string;
}

export interface GroupArchiveData {
  items: ArchivedGroup[];
}

export const DEFAULT_GROUP_ARCHIVE_DATA: GroupArchiveData = { items: [] };

export interface GroupArchiveServiceOptions {
  storage: FeatureStorage<GroupArchiveData>;
  stateStore: StateStore;
  groups: GroupsService;
  tabPort: TabPort;
  itemPort: ItemPort;
  events: EventBus;
  logger: ScopedLogger;
  l10n: { t(key: string, vars?: Record<string, unknown>): string };
  now?: () => number;
}

export interface ArchiveGroupResult {
  archiveId: string;
  groupId: string;
  name: string;
  archivedTabs: number;
}

export interface RestoreGroupResult {
  archiveId: string;
  groupId: string;
  name: string;
  opened: number;
  missing: number;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function randomId(prefix: string): string {
  try {
    const cryptoObj = (globalThis as any).crypto;
    if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
      return `${prefix}-${cryptoObj.randomUUID()}`;
    }
  } catch {
    // Fall through.
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Group Archive: stores a group's metadata and member descriptors, closes its
 * tabs and removes it from the active workspace. Restore reopens members and
 * recreates the group with the original id, so associated notes / collections
 * bindings (keyed by group id in their own feature namespaces) come back too.
 */
export class GroupArchiveService {
  private readonly deps: GroupArchiveServiceOptions;
  private readonly now: () => number;

  constructor(deps: GroupArchiveServiceOptions) {
    this.deps = deps;
    this.now = deps.now ?? (() => Date.now());
  }

  list(): ArchivedGroup[] {
    return this.deps.storage
      .get()
      .items.slice()
      .sort((a, b) => b.archivedAt - a.archivedAt);
  }

  get(id: string): ArchivedGroup | undefined {
    return this.deps.storage.get().items.find((item) => item.id === id);
  }

  count(): number {
    return this.deps.storage.get().items.length;
  }

  async archive(windowId: WindowId, groupId: string, note?: string): Promise<ArchiveGroupResult> {
    const state = this.deps.stateStore.peek();
    const group = state.core.groups[groupId];
    if (!group) {
      throw new Error("Group not found");
    }
    const before = await this.deps.events.emit("group:beforeArchive", { windowId, groupId });
    if (before.cancelled) {
      throw new CommandCancelledError(before.reason ?? "cancelled");
    }

    const members: ArchivedMember[] = [];
    const closures: Array<{ windowId: WindowId; tabId: string }> = [];
    for (const [wid, byTab] of Object.entries(state.core.bindings)) {
      for (const binding of Object.values(byTab)) {
        if (binding.groupId !== groupId || binding.orphaned) {
          continue;
        }
        const descriptor = binding.descriptor;
        if (descriptor.kind === "library") {
          continue;
        }
        members.push({
          kind: descriptor.kind,
          ...(descriptor.itemID !== undefined ? { itemID: descriptor.itemID } : {}),
          title: descriptor.title,
          ...(descriptor.icon ? { icon: descriptor.icon } : {}),
          order: binding.order,
          descriptor: clone(descriptor),
        });
        closures.push({ windowId: wid, tabId: binding.tabId });
      }
    }
    members.sort((a, b) => a.order - b.order);
    closures.sort((a, b) => a.windowId.localeCompare(b.windowId));

    const archiveId = randomId("arc");
    const record: ArchivedGroup = {
      id: archiveId,
      group: clone(group),
      members,
      archivedAt: this.now(),
      ...(windowId ? { sourceWindowId: windowId } : {}),
      ...(typeof note === "string" && note.trim() ? { note: note.trim() } : {}),
    };
    // Persist the record first: even if closing tabs fails part-way, the group
    // and its member descriptors are already safe in the archive.
    await this.deps.storage.update((draft) => {
      draft.items.unshift(record);
    });

    // Close live member tabs, window by window.
    const byWindow = new Map<WindowId, string[]>();
    for (const closure of closures) {
      const list = byWindow.get(closure.windowId) ?? [];
      list.push(closure.tabId);
      byWindow.set(closure.windowId, list);
    }
    for (const [wid, tabIds] of byWindow) {
      const live = new Set(this.deps.tabPort.listTabs(wid).map((tab) => tab.tabId));
      const closeIds = tabIds.filter((tabId) => live.has(tabId));
      if (closeIds.length) {
        try {
          await this.deps.tabPort.close(wid, closeIds);
        } catch (error) {
          this.deps.logger.warn("archive.close_failed", "Could not close archived tabs", {
            windowId: wid,
            groupId,
            error: String(error),
          });
        }
      }
    }
    for (const closure of closures) {
      try {
        this.deps.tabPort.setGroupHint(closure.windowId, closure.tabId, null);
      } catch {
        // Tab may already be gone.
      }
    }

    this.deps.stateStore.mutate((draft) => {
      for (const [wid, byTab] of Object.entries(draft.core.bindings)) {
        let touched = false;
        for (const [tabId, binding] of Object.entries(byTab)) {
          if (binding.groupId === groupId) {
            delete byTab[tabId];
            touched = true;
          }
        }
        if (touched && !Object.keys(byTab).length) {
          delete draft.core.bindings[wid];
        }
      }
      delete draft.core.groups[groupId];
      const ordered = Object.values(draft.core.groups).sort((a, b) => a.order - b.order);
      ordered.forEach((item, index) => {
        item.order = index;
      });
    });

    for (const closure of closures) {
      await this.deps.events.emit("tab:unbound", {
        windowId: closure.windowId,
        tabId: closure.tabId,
        groupId,
        reason: "group-archived",
      });
    }
    this.deps.logger.info("archive.archived", "Group archived", {
      archiveId,
      groupId,
      name: group.name,
      archivedTabs: members.length,
    });
    await this.deps.events.emit("group:archived", {
      archiveId,
      groupId,
      name: group.name,
      tabs: members.length,
    });
    return { archiveId, groupId, name: group.name, archivedTabs: members.length };
  }

  async restore(archiveId: string, windowId: WindowId): Promise<RestoreGroupResult> {
    const record = this.get(archiveId);
    if (!record) {
      throw new Error("Archive entry not found");
    }
    const state = this.deps.stateStore.peek();
    const original = record.group;
    const idCollision = Boolean(state.core.groups[original.id]);
    const createInput: Record<string, unknown> = {
      name: original.name,
      color: original.color as GroupColorToken,
      ...(original.icon ? { icon: original.icon } : {}),
      ...(original.description ? { description: original.description } : {}),
      bindActive: false,
      createdAt: original.createdAt,
    };
    if (!idCollision) {
      createInput.id = original.id;
    }
    const created = await this.deps.groups.createGroup(createInput as any);
    if (original.collapsed) {
      await this.deps.groups.updateGroup(created.id, { collapsed: true });
    }
    if (original.locked) {
      await this.deps.groups.updateGroup(created.id, { locked: true });
    }

    let opened = 0;
    let missing = 0;
    const sorted = record.members.slice().sort((a, b) => a.order - b.order);
    for (const member of sorted) {
      if (
        member.itemID === undefined ||
        !this.deps.itemPort.exists(member.itemID)
      ) {
        missing += 1;
        continue;
      }
      const tabId = await this.deps.tabPort.openTab(windowId, {
        kind: member.kind,
        itemID: member.itemID,
        title: member.title,
      });
      if (!tabId) {
        missing += 1;
        continue;
      }
      try {
        await this.deps.groups.bindTab(windowId, tabId, created.id);
        opened += 1;
      } catch (error) {
        missing += 1;
        this.deps.logger.warn("archive.bind_failed", "Could not bind reopened tab", {
          archiveId,
          tabId,
          error: String(error),
        });
      }
    }

    await this.deps.storage.update((draft) => {
      draft.items = draft.items.filter((item) => item.id !== archiveId);
    });
    this.deps.logger.info("archive.restored", "Archived group restored", {
      archiveId,
      groupId: created.id,
      name: created.name,
      opened,
      missing,
    });
    await this.deps.events.emit("group:unarchived", {
      archiveId,
      groupId: created.id,
      originalGroupId: original.id,
      opened,
      missing,
    });
    return { archiveId, groupId: created.id, name: created.name, opened, missing };
  }

  async setNote(archiveId: string, note: string): Promise<ArchivedGroup> {
    const existing = this.get(archiveId);
    if (!existing) {
      throw new Error("Archive entry not found");
    }
    const trimmed = String(note ?? "").trim();
    await this.deps.storage.update((draft) => {
      const record = draft.items.find((item) => item.id === archiveId);
      if (!record) {
        return;
      }
      if (trimmed) {
        record.note = trimmed;
      } else {
        delete record.note;
      }
    });
    const updated = this.get(archiveId) ?? existing;
    this.deps.logger.info("archive.note_updated", "Archive note updated", {
      archiveId,
      hasNote: Boolean(trimmed),
    });
    await this.deps.events.emit("group:archiveNoteUpdated", {
      archiveId,
      groupId: existing.group.id,
      hasNote: Boolean(trimmed),
    });
    return updated;
  }

  async remove(archiveId: string): Promise<{ archiveId: string; groupId: string; name: string }> {
    const record = this.get(archiveId);
    if (!record) {
      throw new Error("Archive entry not found");
    }
    await this.deps.storage.update((draft) => {
      draft.items = draft.items.filter((item) => item.id !== archiveId);
    });
    // Let features that key data by group id clean up their orphaned entries.
    await this.deps.events.emit("group:deleted", {
      groupId: record.group.id,
      affectedBindings: 0,
      fromArchive: true,
    });
    this.deps.logger.info("archive.deleted", "Archived group deleted permanently", {
      archiveId,
      groupId: record.group.id,
      name: record.group.name,
    });
    await this.deps.events.emit("group:archiveDeleted", {
      archiveId,
      groupId: record.group.id,
    });
    return { archiveId, groupId: record.group.id, name: record.group.name };
  }
}
