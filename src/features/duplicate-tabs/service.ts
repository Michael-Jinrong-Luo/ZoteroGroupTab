import type { TabKind } from "../../core/domain/types";
import type { ItemPort, TabPort } from "../../core/ports";
import { isCancelledError } from "../../kernel/errors";
import type { ScopedLogger } from "../../kernel/logger";
import type { GroupsService } from "../groups-core/types";

export interface DuplicateTabInfo {
  tabId: string;
  title: string;
  kind: TabKind;
  groupId?: string;
  selected: boolean;
  index: number;
}

export interface DuplicateGroup {
  itemID: number;
  title: string;
  tabs: DuplicateTabInfo[];
}

export interface DuplicateCloseResult {
  closed: number;
  skipped: number;
  closedTabIds: string[];
}

export interface DuplicateMoveResult {
  bound: number;
  skipped: number;
}

export interface DuplicateTabsServiceOptions {
  groups: GroupsService;
  tabPort: TabPort;
  itemPort: ItemPort;
  logger: ScopedLogger;
}

/**
 * Detects tabs that show the same Zotero item in one window and offers safe
 * cleanup: keep one, move all duplicates into one group, or keep all. Locked
 * groups are respected because unbind/bind go through GroupsService.
 */
export class DuplicateTabsService {
  private readonly groups: GroupsService;
  private readonly tabPort: TabPort;
  private readonly itemPort: ItemPort;
  private readonly logger: ScopedLogger;
  private readonly dismissed = new Set<string>();

  constructor(options: DuplicateTabsServiceOptions) {
    this.groups = options.groups;
    this.tabPort = options.tabPort;
    this.itemPort = options.itemPort;
    this.logger = options.logger;
  }

  scan(windowId: string, options: { includeDismissed?: boolean } = {}): DuplicateGroup[] {
    const snapshot = this.groups.getWindowSnapshot(windowId);
    const bindingByTab = new Map(
      snapshot.bindings.filter((binding) => !binding.orphaned).map((binding) => [binding.tabId, binding]),
    );
    const byItem = new Map<number, DuplicateGroup>();
    for (const tab of snapshot.liveTabs) {
      if (tab.pinned || tab.itemID === undefined) {
        continue;
      }
      let group = byItem.get(tab.itemID);
      if (!group) {
        const title =
          tab.title || this.itemPort.getInfo(tab.itemID)?.title || `Item ${tab.itemID}`;
        group = { itemID: tab.itemID, title, tabs: [] };
        byItem.set(tab.itemID, group);
      }
      const binding = bindingByTab.get(tab.tabId);
      group.tabs.push({
        tabId: tab.tabId,
        title: tab.title,
        kind: tab.kind,
        ...(binding ? { groupId: binding.groupId } : {}),
        selected: tab.selected,
        index: tab.index,
      });
    }
    const result: DuplicateGroup[] = [];
    for (const group of byItem.values()) {
      if (group.tabs.length < 2) {
        continue;
      }
      if (!options.includeDismissed && this.dismissed.has(`${windowId}:${group.itemID}`)) {
        continue;
      }
      group.tabs.sort((a, b) => a.index - b.index);
      result.push(group);
    }
    result.sort((a, b) => (a.tabs[0]?.index ?? 0) - (b.tabs[0]?.index ?? 0));
    return result;
  }

  async keepOne(windowId: string, itemID: number): Promise<DuplicateCloseResult> {
    const group = this.scan(windowId, { includeDismissed: true }).find((item) => item.itemID === itemID);
    if (!group) {
      return { closed: 0, skipped: 0, closedTabIds: [] };
    }
    const keep =
      group.tabs.find((tab) => tab.selected) ??
      group.tabs.find((tab) => Boolean(tab.groupId)) ??
      group.tabs[0]!;
    return this.keep(windowId, itemID, keep.tabId);
  }

  async keep(windowId: string, itemID: number, keepTabId: string): Promise<DuplicateCloseResult> {
    const group = this.scan(windowId, { includeDismissed: true }).find((item) => item.itemID === itemID);
    if (!group) {
      return { closed: 0, skipped: 0, closedTabIds: [] };
    }
    const result: DuplicateCloseResult = { closed: 0, skipped: 0, closedTabIds: [] };
    for (const tab of group.tabs) {
      if (tab.tabId === keepTabId) {
        continue;
      }
      if (tab.groupId) {
        try {
          await this.groups.unbindTab(windowId, tab.tabId, "duplicate");
        } catch (error) {
          if (isCancelledError(error)) {
            result.skipped += 1;
            continue;
          }
          this.logger.warn("duplicates.unbind_failed", "Could not unbind duplicate tab", {
            windowId,
            tabId: tab.tabId,
            error: String(error),
          });
          result.skipped += 1;
          continue;
        }
      }
      try {
        await this.tabPort.close(windowId, [tab.tabId]);
        result.closed += 1;
        result.closedTabIds.push(tab.tabId);
      } catch (error) {
        this.logger.warn("duplicates.close_failed", "Could not close duplicate tab", {
          windowId,
          tabId: tab.tabId,
          error: String(error),
        });
        result.skipped += 1;
      }
    }
    this.logger.info("duplicates.closed", "Duplicate tabs closed", {
      windowId,
      itemID,
      keepTabId,
      closed: result.closed,
      skipped: result.skipped,
    });
    return result;
  }

  async moveTogether(
    windowId: string,
    itemID: number,
    groupId: string,
  ): Promise<DuplicateMoveResult> {
    const group = this.scan(windowId, { includeDismissed: true }).find((item) => item.itemID === itemID);
    if (!group) {
      return { bound: 0, skipped: 0 };
    }
    let bound = 0;
    let skipped = 0;
    for (const tab of group.tabs) {
      if (tab.groupId === groupId) {
        bound += 1;
        continue;
      }
      try {
        await this.groups.bindTab(windowId, tab.tabId, groupId);
        bound += 1;
      } catch (error) {
        if (!isCancelledError(error)) {
          this.logger.warn("duplicates.bind_failed", "Could not move duplicate tab into group", {
            windowId,
            tabId: tab.tabId,
            groupId,
            error: String(error),
          });
        }
        skipped += 1;
      }
    }
    this.logger.info("duplicates.moved", "Duplicate tabs moved into group", {
      windowId,
      itemID,
      groupId,
      bound,
      skipped,
    });
    return { bound, skipped };
  }

  dismiss(windowId: string, itemID: number): void {
    this.dismissed.add(`${windowId}:${itemID}`);
    this.logger.info("duplicates.dismissed", "Duplicate tabs kept", { windowId, itemID });
  }

  clearWindow(windowId: string): void {
    for (const key of [...this.dismissed]) {
      if (key.startsWith(`${windowId}:`)) {
        this.dismissed.delete(key);
      }
    }
  }
}
