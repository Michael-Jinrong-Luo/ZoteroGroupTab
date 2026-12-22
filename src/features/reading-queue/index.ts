import type {
  CommandContribution,
  FeatureContext,
  FeatureModule,
  SlotContribution,
  UiContext,
} from "../../kernel/contracts";
import type { ItemPort, TabPort } from "../../core/ports";
import type { GroupsService } from "../groups-core/types";
import {
  DEFAULT_READING_DATA,
  READING_STATUSES,
  ReadingQueueService,
  isReadingStatus,
  type ReadingData,
  type ReadingEntry,
} from "./service";

let service: ReadingQueueService | undefined;
let itemPortRef: ItemPort | undefined;

function requireService(): ReadingQueueService {
  if (!service) {
    throw new Error("reading-queue service is not ready");
  }
  return service;
}

function el(doc: Document, tag: string, className: string, text?: string): HTMLElement {
  const node = doc.createElement(tag);
  node.className = className;
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function button(doc: Document, className: string, label: string, onClick: () => void): HTMLButtonElement {
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.className = className;
  btn.textContent = label;
  btn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onClick();
  });
  return btn;
}

function itemTitle(itemID: number): string {
  return itemPortRef?.getInfo(itemID)?.title ?? `Item ${itemID}`;
}

const commands: CommandContribution[] = [
  {
    id: "reading.setStatus",
    title: "grouptab-reading-title",
    async run(args, ctx) {
      const itemID = Number(args?.itemID);
      const status = args?.status;
      if (!Number.isFinite(itemID) || !isReadingStatus(status)) {
        throw new Error("itemID and a valid status are required");
      }
      const entry = await requireService().setStatus(itemID, status);
      ctx.services.tryGet<UiContext>("ui")?.refresh();
      return entry;
    },
  },
  {
    id: "reading.cycleStatus",
    title: "grouptab-reading-title",
    async run(args, ctx) {
      const itemID = Number(args?.itemID);
      if (!Number.isFinite(itemID)) {
        throw new Error("itemID is required");
      }
      const entry = await requireService().cycleStatus(itemID);
      ctx.services.tryGet<UiContext>("ui")?.refresh();
      return entry;
    },
  },
  {
    id: "reading.add",
    title: "grouptab-reading-add-current",
    async run(args, ctx) {
      const itemID = Number(args?.itemID);
      const status = isReadingStatus(args?.status) ? args.status : "to-read";
      const entry = await requireService().add(itemID, status);
      const ui = ctx.services.tryGet<UiContext>("ui");
      ui?.toast(ctx.l10n.t("grouptab-reading-added"), "info");
      ui?.refresh();
      return entry;
    },
  },
  {
    id: "reading.addCurrent",
    title: "grouptab-reading-add-current",
    palette: true,
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      if (!windowId) {
        throw new Error("windowId is required");
      }
      const ui = ctx.services.tryGet<UiContext>("ui");
      const entry = await requireService().addCurrent(windowId);
      if (!entry) {
        ui?.toast(ctx.l10n.t("grouptab-reading-no-item"), "warn");
        return null;
      }
      ui?.toast(ctx.l10n.t("grouptab-reading-added"), "info");
      ui?.refresh();
      return entry;
    },
  },
  {
    id: "reading.remove",
    title: "grouptab-reading-remove",
    async run(args, ctx) {
      const itemID = Number(args?.itemID);
      if (!Number.isFinite(itemID)) {
        throw new Error("itemID is required");
      }
      const ok = await requireService().remove(itemID);
      ctx.services.tryGet<UiContext>("ui")?.refresh();
      return ok;
    },
  },
  {
    id: "reading.next",
    title: "grouptab-reading-next",
    palette: true,
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      if (!windowId) {
        throw new Error("windowId is required");
      }
      const groupId = typeof args?.groupId === "string" ? args.groupId : undefined;
      const ui = ctx.services.tryGet<UiContext>("ui");
      const candidate = await requireService().next(windowId, groupId);
      ui?.toast(
        ctx.l10n.t(candidate ? "grouptab-reading-next-jump" : "grouptab-reading-none-left"),
        "info",
      );
      ui?.refresh();
      return candidate;
    },
  },
];

const slots: SlotContribution[] = [
  {
    id: "reading-queue.slot.group",
    slot: "panel.group.sections",
    priority: 50,
    render(ctx) {
      const svc = requireService();
      const doc: Document = ctx.document;
      const l10n = ctx.l10n;
      const progress = svc.groupProgress(ctx.windowId, ctx.group.id);
      if (!progress.total) {
        return null;
      }
      const row = el(doc, "div", "gt-group-reading");
      row.setAttribute("data-reading-total", String(progress.total));
      row.setAttribute("data-reading-done", String(progress.done));
      row.appendChild(
        el(
          doc,
          "span",
          "gt-reading-text",
          l10n.t("grouptab-reading-progress", { done: progress.done, total: progress.total }),
        ),
      );
      const bar = el(doc, "div", "gt-reading-bar");
      const fill = el(doc, "div", "gt-reading-bar-fill");
      fill.style.width = `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%`;
      bar.appendChild(fill);
      row.appendChild(bar);
      if (progress.next) {
        row.appendChild(
          button(doc, "gt-btn gt-reading-next-btn", l10n.t("grouptab-reading-next"), () => {
            void ctx.execute("reading.next", { groupId: ctx.group.id });
          }),
        );
      }
      return row;
    },
  },
  {
    id: "reading-queue.slot.panel",
    slot: "hub.panels",
    title: "grouptab-reading-title",
    icon: "book",
    priority: 30,
    render(ctx) {
      const svc = requireService();
      const doc: Document = ctx.document;
      const l10n = ctx.l10n;
      const entries = svc.list();
      const details = doc.createElement("details");
      details.className = "gt-details gt-reading";

      const summary = doc.createElement("summary");
      summary.appendChild(el(doc, "span", "gt-summary-label", l10n.t("grouptab-reading-title")));
      summary.appendChild(el(doc, "span", "gt-section-count", String(entries.length)));
      details.appendChild(summary);

      const body = el(doc, "div", "gt-details-body");

      const counts = { "to-read": 0, reading: 0, done: 0 } as Record<string, number>;
      for (const entry of entries) {
        counts[entry.status] = (counts[entry.status] ?? 0) + 1;
      }
      body.appendChild(
        el(
          doc,
          "div",
          "gt-reading-summary-text",
          l10n.t("grouptab-reading-counts", {
            toRead: counts["to-read"] ?? 0,
            reading: counts.reading ?? 0,
            done: counts.done ?? 0,
          }),
        ),
      );

      const toolbar = el(doc, "div", "gt-reading-toolbar");
      toolbar.appendChild(
        button(doc, "gt-btn gt-reading-add", l10n.t("grouptab-reading-add-current"), () => {
          void ctx.execute("reading.addCurrent", {});
        }),
      );
      toolbar.appendChild(
        button(doc, "gt-btn gt-reading-next", l10n.t("grouptab-reading-next"), () => {
          void ctx.execute("reading.next", {});
        }),
      );
      body.appendChild(toolbar);

      const list = el(doc, "div", "gt-reading-list");
      if (!entries.length) {
        list.appendChild(el(doc, "div", "gt-empty", l10n.t("grouptab-reading-empty")));
      }
      for (const entry of entries) {
        list.appendChild(renderEntryRow(doc, l10n, ctx, entry));
      }
      body.appendChild(list);

      details.appendChild(body);
      return details;
    },
  },
];

function renderEntryRow(
  doc: Document,
  l10n: FeatureContext["l10n"],
  ctx: any,
  entry: ReadingEntry,
): HTMLElement {
  const row = el(doc, "div", "gt-reading-row");
  row.setAttribute("data-item-id", String(entry.itemID));
  const main = el(doc, "div", "gt-reading-main");
  main.appendChild(el(doc, "div", "gt-reading-title", itemTitle(entry.itemID)));
  main.appendChild(
    el(
      doc,
      "div",
      `gt-reading-meta gt-reading-status-${entry.status}`,
      l10n.t(`grouptab-reading-${entry.status}`),
    ),
  );
  row.appendChild(main);

  const actions = el(doc, "div", "gt-reading-actions");
  const select = doc.createElement("select");
  select.className = "gt-select gt-reading-status-select";
  for (const status of READING_STATUSES) {
    const option = doc.createElement("option");
    option.value = status;
    option.textContent = l10n.t(`grouptab-reading-${status}`);
    option.selected = status === entry.status;
    select.appendChild(option);
  }
  select.addEventListener("change", () => {
    void ctx.execute("reading.setStatus", { itemID: entry.itemID, status: select.value });
  });
  actions.appendChild(select);
  actions.appendChild(
    button(doc, "gt-btn gt-danger gt-reading-remove", l10n.t("grouptab-reading-remove"), () => {
      void ctx.execute("reading.remove", { itemID: entry.itemID });
    }),
  );
  row.appendChild(actions);
  return row;
}

/**
 * Reading queue: per-item to-read / reading / done status shared across tabs
 * and workspaces, per-group progress with a "next unread" jump, and a global
 * queue panel section.
 */
export const readingQueueFeature: FeatureModule = {
  id: "reading-queue",
  name: "Reading Queue",
  version: "0.1.0",
  requires: ["groups-core"],
  enabledByDefault: true,
  commands,
  slots,
  setup(ctx: FeatureContext) {
    const groups = ctx.services.get<GroupsService>("groups");
    const tabPort = ctx.services.get<TabPort>("tabPort");
    const itemPort = ctx.services.get<ItemPort>("itemPort");
    const storage = ctx.storage.namespace<ReadingData>("reading-queue", {
      schemaVersion: 1,
      defaultData: DEFAULT_READING_DATA,
    });
    itemPortRef = itemPort;
    service = new ReadingQueueService({
      storage,
      groups,
      tabPort,
      itemPort,
      logger: ctx.logger,
    });
    const svc = service;
    ctx.services.provide("readingQueue", svc);
    ctx.disposables.addFn(() => {
      if (service === svc) {
        service = undefined;
      }
    });
    ctx.logger.info("feature.setup", "reading-queue ready", { entries: svc.list().length });
  },
};
