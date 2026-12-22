import type { FeatureStorage, L10n } from "../../kernel/contracts";
import type { ItemPort, LibraryPort, TabPort } from "../../core/ports";
import { isCancelledError } from "../../kernel/errors";
import type { ScopedLogger } from "../../kernel/logger";
import type { GroupsService } from "../groups-core/types";

export interface CollectionLink {
  id: string;
  groupId: string;
  collectionID: number;
  collectionName?: string;
  createdAt: number;
}

export interface CollectionSyncData {
  links: CollectionLink[];
}

export const DEFAULT_COLLECTION_SYNC_DATA: CollectionSyncData = { links: [] };

export interface CollectionPushResult {
  mode: "create" | "update";
  collectionID: number;
  collectionName: string;
  added: number;
  skipped: number;
}

export interface CollectionConfirmRequest {
  needsConfirm: true;
  groupId: string;
  groupName: string;
  collectionName: string;
  count: number;
  mode: "create" | "update";
}

export type CollectionPushOutcome = CollectionPushResult | CollectionConfirmRequest;

export function isCollectionConfirm(value: CollectionPushOutcome): value is CollectionConfirmRequest {
  return (value as CollectionConfirmRequest)?.needsConfirm === true;
}

export interface CollectionSyncServiceOptions {
  storage: FeatureStorage<CollectionSyncData>;
  groups: GroupsService;
  tabPort: TabPort;
  itemPort: ItemPort;
  library: LibraryPort;
  logger: ScopedLogger;
  l10n: L10n;
  events?: { emit(event: string, payload: Record<string, unknown>): Promise<unknown> };
  now?: () => number;
  newId?: (prefix: string) => string;
}

function defaultNewId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Collection sync: links groups to Zotero collections. Opening a tab whose
 * item belongs to a linked collection auto-assigns it to the linked group.
 * Creating / updating collections from a group is never automatic: callers
 * must pass `confirmed: true` after user confirmation, and failures roll back
 * (the adapter runs collection creation in a transaction).
 */
export class CollectionSyncService {
  private readonly storage: FeatureStorage<CollectionSyncData>;
  private readonly groups: GroupsService;
  private readonly tabPort: TabPort;
  private readonly itemPort: ItemPort;
  private readonly library: LibraryPort;
  private readonly logger: ScopedLogger;
  private readonly l10n: L10n;
  private readonly events?: CollectionSyncServiceOptions["events"];
  private readonly now: () => number;
  private readonly newId: (prefix: string) => string;

  constructor(options: CollectionSyncServiceOptions) {
    this.storage = options.storage;
    this.groups = options.groups;
    this.tabPort = options.tabPort;
    this.itemPort = options.itemPort;
    this.library = options.library;
    this.logger = options.logger;
    this.l10n = options.l10n;
    this.events = options.events;
    this.now = options.now ?? (() => Date.now());
    this.newId = options.newId ?? defaultNewId;
  }

  list(): CollectionLink[] {
    return this.storage.get().links.slice();
  }

  getByGroup(groupId: string): CollectionLink | undefined {
    return this.storage.get().links.find((link) => link.groupId === groupId);
  }

  getByCollection(collectionID: number): CollectionLink | undefined {
    return this.storage.get().links.find((link) => link.collectionID === collectionID);
  }

  async link(groupId: string, collectionID: number): Promise<CollectionLink> {
    if (!this.groups.getGroup(groupId)) {
      throw new Error("Group not found");
    }
    const info = await this.library.getCollectionInfo(collectionID);
    if (!info) {
      throw new Error(this.l10n.t("grouptab-collection-sync-no-collection"));
    }
    const existing = this.getByGroup(groupId);
    const link: CollectionLink = {
      id: existing?.id ?? this.newId("clink"),
      groupId,
      collectionID: info.id,
      collectionName: info.name,
      createdAt: existing?.createdAt ?? this.now(),
    };
    await this.storage.update((draft) => {
      draft.links = draft.links.filter(
        (item) => item.groupId !== groupId && item.collectionID !== info.id,
      );
      draft.links.push(link);
    });
    this.logger.info("collectionSync.linked", "Group linked to collection", {
      groupId,
      collectionID: info.id,
      collectionName: info.name,
    });
    await this.events?.emit("collectionSync:linked", {
      groupId,
      collectionID: info.id,
      collectionName: info.name,
    });
    return link;
  }

  async unlink(groupId: string): Promise<boolean> {
    let removed = false;
    let collectionID: number | undefined;
    await this.storage.update((draft) => {
      const before = draft.links.length;
      const link = draft.links.find((item) => item.groupId === groupId);
      collectionID = link?.collectionID;
      draft.links = draft.links.filter((item) => item.groupId !== groupId);
      removed = draft.links.length !== before;
    });
    if (removed) {
      this.logger.info("collectionSync.unlinked", "Group unlinked from collection", {
        groupId,
        collectionID: collectionID ?? null,
      });
      await this.events?.emit("collectionSync:unlinked", { groupId });
    }
    return removed;
  }

  async removeForGroup(groupId: string): Promise<void> {
    const existed = Boolean(this.getByGroup(groupId));
    if (!existed) {
      return;
    }
    await this.storage.update((draft) => {
      draft.links = draft.links.filter((item) => item.groupId !== groupId);
    });
    this.logger.info("collectionSync.group_deleted_unlink", "Group deleted; collection link removed", {
      groupId,
    });
  }

  async collectGroupItemIDs(groupId: string): Promise<{ itemIDs: number[]; skipped: number }> {
    const seen = new Set<number>();
    let skipped = 0;
    for (const ref of this.groups.listWindows()) {
      const view = this.groups
        .getWindowSnapshot(ref.windowId)
        .groups.find((item) => item.group.id === groupId);
      if (!view) {
        continue;
      }
      for (const member of view.members) {
        const descriptor = member.descriptor;
        if (descriptor.itemID === undefined || descriptor.kind === "library") {
          skipped += 1;
          continue;
        }
        const topLevel = await this.library.resolveTopLevelItemID(descriptor.itemID);
        if (topLevel === undefined) {
          skipped += 1;
          continue;
        }
        seen.add(topLevel);
      }
    }
    return { itemIDs: [...seen], skipped };
  }

  async pushGroup(
    groupId: string,
    options: { confirmed?: boolean; mode?: "create" | "update" } = {},
  ): Promise<CollectionPushOutcome> {
    const group = this.groups.getGroup(groupId);
    if (!group) {
      throw new Error("Group not found");
    }
    const existing = this.getByGroup(groupId);
    const { itemIDs, skipped } = await this.collectGroupItemIDs(groupId);
    if (!itemIDs.length) {
      throw new Error(this.l10n.t("grouptab-collection-sync-no-items"));
    }
    if (options.confirmed !== true) {
      return {
        needsConfirm: true,
        groupId,
        groupName: group.name,
        collectionName: existing?.collectionName ?? group.name,
        count: itemIDs.length,
        mode: existing ? "update" : "create",
      };
    }

    if (existing) {
      const info = await this.library.getCollectionInfo(existing.collectionID);
      if (!info) {
        throw new Error(this.l10n.t("grouptab-collection-sync-failed-toast"));
      }
      const result = await this.library.addItemsToCollection(existing.collectionID, itemIDs);
      if (!result) {
        throw new Error(this.l10n.t("grouptab-collection-sync-failed-toast"));
      }
      await this.storage.update((draft) => {
        const link = draft.links.find((item) => item.id === existing.id);
        if (link) {
          link.collectionName = info.name;
        }
      });
      const outcome: CollectionPushResult = {
        mode: "update",
        collectionID: existing.collectionID,
        collectionName: info.name,
        added: result.added,
        skipped,
      };
      this.logger.info("collectionSync.pushed", "Group items written to linked collection", {
        groupId,
        ...outcome,
      });
      await this.events?.emit("collectionSync:pushed", { groupId, ...outcome });
      return outcome;
    }

    const created = await this.library.createCollection(group.name, itemIDs);
    if (!created) {
      throw new Error(this.l10n.t("grouptab-collection-sync-failed-toast"));
    }
    const link: CollectionLink = {
      id: this.newId("clink"),
      groupId,
      collectionID: created.id,
      collectionName: created.name,
      createdAt: this.now(),
    };
    await this.storage.update((draft) => {
      draft.links = draft.links.filter(
        (item) => item.groupId !== groupId && item.collectionID !== created.id,
      );
      draft.links.push(link);
    });
    const outcome: CollectionPushResult = {
      mode: "create",
      collectionID: created.id,
      collectionName: created.name,
      added: created.added,
      skipped,
    };
    this.logger.info("collectionSync.pushed", "Collection created from group", {
      groupId,
      ...outcome,
    });
    await this.events?.emit("collectionSync:pushed", { groupId, ...outcome });
    return outcome;
  }

  async applyAuto(windowId: string): Promise<{ bound: number; skipped: number }> {
    const links = this.list();
    if (!links.length) {
      return { bound: 0, skipped: 0 };
    }
    const snapshot = this.groups.getWindowSnapshot(windowId);
    let bound = 0;
    let skipped = 0;
    for (const tab of snapshot.ungrouped) {
      if (tab.pinned || tab.kind === "library" || tab.itemID === undefined) {
        continue;
      }
      const facts = await this.itemPort.getFacts(tab.itemID);
      if (!facts || !facts.collectionIDs.length) {
        continue;
      }
      const link = links.find(
        (item) =>
          facts.collectionIDs.includes(item.collectionID) && Boolean(this.groups.getGroup(item.groupId)),
      );
      if (!link) {
        continue;
      }
      try {
        await this.groups.bindTab(windowId, tab.tabId, link.groupId);
        bound += 1;
        this.logger.info("collectionSync.auto_assigned", "Tab auto-assigned from linked collection", {
          windowId,
          tabId: tab.tabId,
          groupId: link.groupId,
          collectionID: link.collectionID,
          collectionName: link.collectionName ?? null,
        });
      } catch (error) {
        skipped += 1;
        if (!isCancelledError(error)) {
          this.logger.warn("collectionSync.auto_failed", "Auto-assign failed", {
            windowId,
            tabId: tab.tabId,
            groupId: link.groupId,
            error: String(error),
          });
        }
      }
    }
    return { bound, skipped };
  }
}
