import type { FeatureStorage } from "../../kernel/contracts";
import type { ItemPort, TabPort } from "../../core/ports";
import type { ScopedLogger } from "../../kernel/logger";
import type { GroupsService } from "../groups-core/types";

export type ReadingStatus = "to-read" | "reading" | "done";

export const READING_STATUSES: readonly ReadingStatus[] = ["to-read", "reading", "done"];

export function isReadingStatus(value: unknown): value is ReadingStatus {
  return typeof value === "string" && (READING_STATUSES as readonly string[]).includes(value);
}

export interface ReadingEntry {
  itemID: number;
  status: ReadingStatus;
  updatedAt: number;
}

export interface ReadingData {
  entries: Record<string, ReadingEntry>;
}

export const DEFAULT_READING_DATA: ReadingData = { entries: {} };

export interface GroupProgress {
  total: number;
  done: number;
  reading: number;
  toRead: number;
  next?: { tabId: string; itemID: number; status: ReadingStatus };
}

export interface NextCandidate {
  tabId: string;
  itemID: number;
  status: ReadingStatus;
}

export interface ReadingQueueServiceOptions {
  storage: FeatureStorage<ReadingData>;
  groups: GroupsService;
  tabPort: TabPort;
  itemPort: ItemPort;
  logger: ScopedLogger;
  now?: () => number;
}

/**
 * Reading queue state keyed by Zotero item id (`ext['reading-queue']`). Shared
 * across tabs, windows and workspaces; persisted by StateStore.
 */
export class ReadingQueueService {
  private readonly storage: FeatureStorage<ReadingData>;
  private readonly groups: GroupsService;
  private readonly tabPort: TabPort;
  private readonly itemPort: ItemPort;
  private readonly logger: ScopedLogger;
  private readonly now: () => number;

  constructor(options: ReadingQueueServiceOptions) {
    this.storage = options.storage;
    this.groups = options.groups;
    this.tabPort = options.tabPort;
    this.itemPort = options.itemPort;
    this.logger = options.logger;
    this.now = options.now ?? (() => Date.now());
  }

  list(): ReadingEntry[] {
    return Object.values(this.storage.get().entries).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  get(itemID: number): ReadingStatus | undefined {
    return this.storage.get().entries[String(itemID)]?.status;
  }

  statusOf(itemID: number): ReadingStatus {
    return this.get(itemID) ?? "to-read";
  }

  async setStatus(itemID: number, status: ReadingStatus): Promise<ReadingEntry> {
    if (!Number.isFinite(itemID)) {
      throw new Error("Invalid itemID");
    }
    const entry: ReadingEntry = { itemID, status, updatedAt: this.now() };
    await this.storage.update((draft) => {
      draft.entries[String(itemID)] = entry;
    });
    this.logger.info("reading.status_changed", "Reading status changed", { itemID, status });
    return entry;
  }

  async add(itemID: number, status: ReadingStatus = "to-read"): Promise<ReadingEntry> {
    if (!Number.isFinite(itemID) || !this.itemPort.exists(itemID)) {
      throw new Error("Item not found");
    }
    const existing = this.storage.get().entries[String(itemID)];
    if (existing) {
      if (existing.status === status) {
        return existing;
      }
      return this.setStatus(itemID, status);
    }
    return this.setStatus(itemID, status);
  }

  async cycleStatus(itemID: number): Promise<ReadingEntry> {
    const current = this.statusOf(itemID);
    const index = READING_STATUSES.indexOf(current);
    const next = READING_STATUSES[(index + 1) % READING_STATUSES.length] ?? "to-read";
    return this.setStatus(itemID, next);
  }

  async remove(itemID: number): Promise<boolean> {
    let removed = false;
    await this.storage.update((draft) => {
      const key = String(itemID);
      if (draft.entries[key]) {
        delete draft.entries[key];
        removed = true;
      }
    });
    if (removed) {
      this.logger.info("reading.removed", "Item removed from reading queue", { itemID });
    }
    return removed;
  }

  async addCurrent(windowId: string): Promise<ReadingEntry | null> {
    const snapshot = this.groups.getWindowSnapshot(windowId);
    const tab = snapshot.liveTabs.find((item) => item.selected);
    if (!tab || tab.itemID === undefined || tab.kind === "library") {
      return null;
    }
    if (!this.itemPort.exists(tab.itemID)) {
      return null;
    }
    const entry = await this.add(tab.itemID, this.get(tab.itemID) ?? "to-read");
    this.logger.info("reading.added_current", "Current tab added to reading queue", {
      windowId,
      tabId: tab.tabId,
      itemID: tab.itemID,
      status: entry.status,
    });
    return entry;
  }

  groupProgress(windowId: string, groupId: string): GroupProgress {
    const view = this.groups.getGroupView(windowId, groupId);
    const progress: GroupProgress = { total: 0, done: 0, reading: 0, toRead: 0 };
    if (!view) {
      return progress;
    }
    let firstReading: NextCandidate | undefined;
    let firstToRead: NextCandidate | undefined;
    for (const member of view.members) {
      const descriptor = member.descriptor;
      if (descriptor.itemID === undefined || descriptor.kind === "library") {
        continue;
      }
      progress.total += 1;
      const status = this.statusOf(descriptor.itemID);
      if (status === "done") {
        progress.done += 1;
      } else if (status === "reading") {
        progress.reading += 1;
        if (!firstReading) {
          firstReading = { tabId: member.tabId, itemID: descriptor.itemID, status };
        }
      } else {
        progress.toRead += 1;
        if (!firstToRead) {
          firstToRead = { tabId: member.tabId, itemID: descriptor.itemID, status };
        }
      }
    }
    const next = firstReading ?? firstToRead;
    if (next) {
      progress.next = next;
    }
    return progress;
  }

  /** Finds and selects the next unread tab, preferring "reading" over "to-read". */
  async next(windowId: string, groupId?: string): Promise<NextCandidate | null> {
    const snapshot = this.groups.getWindowSnapshot(windowId);
    const candidates: Array<{ tabId: string; itemID: number; status: ReadingStatus }> = [];
    for (const view of snapshot.groups) {
      if (groupId && view.group.id !== groupId) {
        continue;
      }
      for (const member of view.members) {
        const descriptor = member.descriptor;
        if (descriptor.itemID === undefined || descriptor.kind === "library") {
          continue;
        }
        const status = this.statusOf(descriptor.itemID);
        if (status === "done") {
          continue;
        }
        candidates.push({ tabId: member.tabId, itemID: descriptor.itemID, status });
      }
    }
    const target =
      candidates.find((candidate) => candidate.status === "reading") ??
      candidates.find((candidate) => candidate.status === "to-read") ??
      null;
    if (!target) {
      return null;
    }
    await this.tabPort.select(windowId, target.tabId);
    this.logger.info("reading.next", "Jumped to next unread tab", {
      windowId,
      groupId: groupId ?? null,
      tabId: target.tabId,
      itemID: target.itemID,
      status: target.status,
    });
    return target;
  }
}
