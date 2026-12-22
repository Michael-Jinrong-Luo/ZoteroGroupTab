import type { TabId, WindowId } from "../../core/domain/types";
import type { ItemPort } from "../../core/ports";
import type { ScopedLogger } from "../../kernel/logger";
import type { GroupsService } from "../groups-core/types";
import type { ReadingQueueService } from "../reading-queue/service";

export type SortKey = "title" | "year" | "dateAdded" | "readingStatus";
export type SortDirection = "asc" | "desc";

export const SORT_KEYS: readonly SortKey[] = ["title", "year", "dateAdded", "readingStatus"];

export function isSortKey(value: unknown): value is SortKey {
  return typeof value === "string" && (SORT_KEYS as readonly string[]).includes(value);
}

export function isSortDirection(value: unknown): value is SortDirection {
  return value === "asc" || value === "desc";
}

export interface GroupSortResult {
  sorted: number;
  order: TabId[];
}

export interface GroupSortServiceOptions {
  groups: GroupsService;
  itemPort: ItemPort;
  reading?: () => ReadingQueueService | undefined;
  logger: ScopedLogger;
}

const READING_RANK: Record<string, number> = {
  reading: 0,
  "to-read": 1,
  done: 2,
};

/**
 * One-shot sorting of a group's member tabs by title, year, date added or
 * reading status. Uses ItemPort metadata and the optional reading-queue
 * service; never changes manual ordering unless explicitly invoked.
 */
export class GroupSortService {
  private readonly groups: GroupsService;
  private readonly itemPort: ItemPort;
  private readonly reading?: () => ReadingQueueService | undefined;
  private readonly logger: ScopedLogger;

  constructor(options: GroupSortServiceOptions) {
    this.groups = options.groups;
    this.itemPort = options.itemPort;
    this.reading = options.reading;
    this.logger = options.logger;
  }

  async sortGroup(
    windowId: WindowId,
    groupId: string,
    by: SortKey,
    direction: SortDirection = "asc",
  ): Promise<GroupSortResult> {
    const view = this.groups.getGroupView(windowId, groupId);
    if (!view) {
      throw new Error("Unknown group");
    }
    const members = view.members;
    if (members.length < 2) {
      return { sorted: members.length, order: members.map((member) => member.tabId) };
    }
    const reading = this.reading?.();
    const keyed = members.map((binding) => {
      const descriptor = binding.descriptor;
      const info =
        descriptor.itemID !== undefined ? this.itemPort.getInfo(descriptor.itemID) : undefined;
      let key: string | number;
      switch (by) {
        case "title":
          key = (info?.title ?? descriptor.title ?? "").toLowerCase();
          break;
        case "year":
          key = info?.year ?? 0;
          break;
        case "dateAdded":
          key = info?.dateAdded ?? "";
          break;
        case "readingStatus": {
          const status =
            descriptor.itemID !== undefined ? (reading?.get(descriptor.itemID) ?? "to-read") : "to-read";
          key = READING_RANK[status] ?? 1;
          break;
        }
      }
      return { binding, key };
    });
    keyed.sort((a, b) => {
      let cmp: number;
      if (typeof a.key === "number" && typeof b.key === "number") {
        cmp = a.key - b.key;
      } else {
        cmp = String(a.key).localeCompare(String(b.key), undefined, {
          numeric: true,
          sensitivity: "base",
        });
      }
      if (cmp === 0) {
        cmp = a.binding.order - b.binding.order;
      }
      return direction === "desc" ? -cmp : cmp;
    });
    const order = keyed.map((item) => item.binding.tabId);
    const result = await this.groups.reorderGroupMembers(windowId, groupId, order);
    this.logger.info("groupSort.sorted", "Group sorted", {
      windowId,
      groupId,
      by,
      direction,
      count: result.length,
    });
    return { sorted: result.length, order: result };
  }
}
