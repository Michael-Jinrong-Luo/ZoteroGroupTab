import type { Group, TabKind } from "../../core/domain/types";
import type { ItemPort, LibraryPort, TabPort } from "../../core/ports";
import type { L10n } from "../../kernel/contracts";
import { isCancelledError } from "../../kernel/errors";
import type { ScopedLogger } from "../../kernel/logger";
import type { GroupsService } from "../groups-core/types";

export interface BatchCandidate {
  sourceItemID: number;
  openItemID: number;
  kind: "reader" | "note";
  title: string;
}

export interface BatchSkippedItem {
  itemID: number;
  title: string;
  reason: "no-attachment" | "unsupported" | "open-failed" | "bind-failed";
}

export interface BatchOpenJob {
  jobId: string;
  windowId: string;
  total: number;
  processed: number;
  opened: number;
  skipped: number;
  running: boolean;
  cancelled: boolean;
}

export interface BatchOpenResult {
  jobId?: string;
  opened: number;
  skipped: number;
  skippedItems: BatchSkippedItem[];
  groupId?: string;
  cancelled: boolean;
}

export interface BatchConfirmRequest {
  needsConfirm: true;
  count: number;
  threshold: number;
}

export type BatchOpenOutcome = BatchOpenResult | BatchConfirmRequest;

export function isConfirmRequest(value: BatchOpenOutcome): value is BatchConfirmRequest {
  return (value as BatchConfirmRequest)?.needsConfirm === true;
}

export interface BatchOpenServiceOptions {
  library: LibraryPort;
  groups: GroupsService;
  tabPort: TabPort;
  itemPort: ItemPort;
  logger: ScopedLogger;
  l10n: L10n;
  threshold: () => number;
  onChange?: () => void;
  newId?: (prefix: string) => string;
}

function defaultNewId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Batch open: resolves selected/collection items to openable PDF/EPUB
 * attachments or notes, opens them as background tabs in a new group,
 * skips items without attachments with a summary, and supports cancellation.
 */
export class BatchOpenService {
  private readonly library: LibraryPort;
  private readonly groups: GroupsService;
  private readonly tabPort: TabPort;
  private readonly itemPort: ItemPort;
  private readonly logger: ScopedLogger;
  private readonly l10n: L10n;
  private readonly threshold: () => number;
  private readonly onChange?: () => void;
  private readonly newId: (prefix: string) => string;
  private job: BatchOpenJob | undefined;
  private cancelRequested = false;

  constructor(options: BatchOpenServiceOptions) {
    this.library = options.library;
    this.groups = options.groups;
    this.tabPort = options.tabPort;
    this.itemPort = options.itemPort;
    this.logger = options.logger;
    this.l10n = options.l10n;
    this.threshold = options.threshold;
    this.onChange = options.onChange;
    this.newId = options.newId ?? defaultNewId;
  }

  currentJob(): BatchOpenJob | undefined {
    return this.job ? { ...this.job } : undefined;
  }

  async prepare(
    itemIDs: number[],
  ): Promise<{ candidates: BatchCandidate[]; skipped: BatchSkippedItem[] }> {
    const candidates: BatchCandidate[] = [];
    const skipped: BatchSkippedItem[] = [];
    const seen = new Set<number>();
    for (const itemID of itemIDs) {
      if (!Number.isFinite(itemID) || seen.has(itemID)) {
        continue;
      }
      seen.add(itemID);
      const info = this.itemPort.getInfo(itemID);
      const title = info?.title ?? `Item ${itemID}`;
      const target = await this.library.resolveOpenTarget(itemID);
      if (!target) {
        skipped.push({
          itemID,
          title,
          reason: this.itemPort.exists(itemID) ? "no-attachment" : "unsupported",
        });
        continue;
      }
      candidates.push({
        sourceItemID: itemID,
        openItemID: target.itemID,
        kind: target.kind,
        title: target.title || title,
      });
    }
    return { candidates, skipped };
  }

  async open(
    itemIDs: number[],
    windowId: string,
    options: { groupName?: string; confirmed?: boolean } = {},
  ): Promise<BatchOpenOutcome> {
    if (this.job?.running) {
      throw new Error("A batch open is already running");
    }
    const threshold = Math.max(1, Math.round(this.threshold()));
    if (itemIDs.length > threshold && options.confirmed !== true) {
      return { needsConfirm: true, count: itemIDs.length, threshold };
    }
    const { candidates, skipped } = await this.prepare(itemIDs);
    const skippedItems = skipped.slice();
    if (!candidates.length) {
      this.logger.info("batch.none_openable", "No openable items found", {
        windowId,
        requested: itemIDs.length,
        skipped: skippedItems.length,
      });
      return { opened: 0, skipped: skippedItems.length, skippedItems, cancelled: false };
    }
    const groupName =
      (options.groupName ?? "").trim() ||
      this.l10n.t("grouptab-batch-default-group", {
        n: this.groups.getWindowSnapshot(windowId).groups.length + 1,
      });
    const jobId = this.newId("batch");
    this.cancelRequested = false;
    this.job = {
      jobId,
      windowId,
      total: candidates.length,
      processed: 0,
      opened: 0,
      skipped: skippedItems.length,
      running: true,
      cancelled: false,
    };
    this.onChange?.();
    this.logger.info("batch.started", "Batch open started", {
      jobId,
      windowId,
      total: candidates.length,
      skipped: skippedItems.length,
    });

    let group: Group | undefined;
    let opened = 0;
    for (const candidate of candidates) {
      if (this.cancelRequested) {
        this.job.cancelled = true;
        break;
      }
      const tabId = await this.tabPort.openTab(windowId, {
        kind: candidate.kind as TabKind,
        itemID: candidate.openItemID,
        title: candidate.title,
      });
      if (!tabId) {
        skippedItems.push({
          itemID: candidate.sourceItemID,
          title: candidate.title,
          reason: "open-failed",
        });
        this.job.skipped += 1;
      } else {
        try {
          if (!group) {
            group = await this.groups.createGroup({ name: groupName, bindActive: false });
          }
          await this.groups.bindTab(windowId, tabId, group.id);
          opened += 1;
          this.job.opened += 1;
        } catch (error) {
          skippedItems.push({
            itemID: candidate.sourceItemID,
            title: candidate.title,
            reason: "bind-failed",
          });
          this.job.skipped += 1;
          if (!isCancelledError(error)) {
            this.logger.warn("batch.bind_failed", "Could not bind opened tab", {
              jobId,
              tabId,
              error: String(error),
            });
          }
        }
      }
      this.job.processed += 1;
      this.onChange?.();
    }
    this.job.running = false;
    const result: BatchOpenResult = {
      jobId,
      opened,
      skipped: skippedItems.length,
      skippedItems,
      ...(group ? { groupId: group.id } : {}),
      cancelled: this.job.cancelled,
    };
    this.logger.info("batch.finished", "Batch open finished", {
      jobId,
      windowId,
      opened,
      skipped: skippedItems.length,
      cancelled: result.cancelled,
      groupId: group?.id ?? null,
    });
    this.onChange?.();
    return result;
  }

  cancel(): boolean {
    if (!this.job?.running) {
      return false;
    }
    this.cancelRequested = true;
    this.logger.info("batch.cancel_requested", "Batch open cancellation requested", {
      jobId: this.job.jobId,
    });
    return true;
  }
}
