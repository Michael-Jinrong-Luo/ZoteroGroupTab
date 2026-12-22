import type {
  CommandContribution,
  CommandRunContext,
  FeatureContext,
  FeatureModule,
  SlotContribution,
  UiContext,
} from "../../kernel/contracts";
import type { ItemPort, LibraryPort, TabPort } from "../../core/ports";
import type { GroupsService } from "../groups-core/types";
import { openChoiceModal } from "../../ui/modal";
import {
  BatchOpenService,
  isConfirmRequest,
  type BatchOpenOutcome,
} from "./service";

let service: BatchOpenService | undefined;
let tabPortRef: TabPort | undefined;

function requireService(): BatchOpenService {
  if (!service) {
    throw new Error("batch-open service is not ready");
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

async function runBatch(
  ctx: CommandRunContext,
  itemIDs: number[],
  windowId: string,
  args: Record<string, unknown>,
): Promise<BatchOpenOutcome> {
  const outcome = await requireService().open(itemIDs, windowId, {
    groupName: typeof args?.groupName === "string" ? args.groupName : undefined,
    confirmed: args?.confirmed === true,
  });
  if (isConfirmRequest(outcome)) {
    return outcome;
  }
  const ui = ctx.services.tryGet<UiContext>("ui");
  if (outcome.opened === 0 && outcome.skipped === 0) {
    ui?.toast(ctx.l10n.t("grouptab-batch-none-openable"), "warn");
  } else {
    ui?.toast(
      ctx.l10n.t("grouptab-batch-opened", {
        opened: outcome.opened,
        skipped: outcome.skipped,
      }),
      outcome.opened > 0 ? "info" : "warn",
    );
    if (outcome.cancelled) {
      ui?.toast(ctx.l10n.t("grouptab-batch-cancelled"), "info");
    }
  }
  ui?.refresh();
  return outcome;
}

const commands: CommandContribution[] = [
  {
    id: "batch.openSelected",
    title: "grouptab-batch-open-selected",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      if (!windowId) {
        throw new Error("windowId is required");
      }
      const library = ctx.services.get<LibraryPort>("libraryPort");
      const ids = await library.getSelectedItemIDs(windowId);
      if (!ids.length) {
        ctx.services
          .tryGet<UiContext>("ui")
          ?.toast(ctx.l10n.t("grouptab-batch-no-selection"), "warn");
        return null;
      }
      return runBatch(ctx, ids, windowId, args ?? {});
    },
  },
  {
    id: "batch.openCollection",
    title: "grouptab-batch-open-collection",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      if (!windowId) {
        throw new Error("windowId is required");
      }
      const library = ctx.services.get<LibraryPort>("libraryPort");
      let collection: { id: number; name: string } | null = null;
      if (args?.collectionID !== undefined && Number.isFinite(Number(args.collectionID))) {
        collection = { id: Number(args.collectionID), name: "" };
      } else {
        collection = await library.getSelectedCollection(windowId);
      }
      if (!collection) {
        ctx.services
          .tryGet<UiContext>("ui")
          ?.toast(ctx.l10n.t("grouptab-batch-no-collection"), "warn");
        return null;
      }
      const ids = await library.getCollectionItemIDs(collection.id);
      if (!ids.length) {
        ctx.services
          .tryGet<UiContext>("ui")
          ?.toast(ctx.l10n.t("grouptab-batch-none-openable"), "warn");
        return null;
      }
      return runBatch(ctx, ids, windowId, {
        ...(args ?? {}),
        groupName:
          typeof args?.groupName === "string"
            ? args.groupName
            : collection.name || undefined,
      });
    },
  },
  {
    id: "batch.cancel",
    title: "grouptab-batch-cancel",
    async run(_args, ctx) {
      const ok = requireService().cancel();
      if (ok) {
        ctx.services
          .tryGet<UiContext>("ui")
          ?.toast(ctx.l10n.t("grouptab-batch-cancelled"), "info");
      }
      return ok;
    },
  },
  {
    id: "batch.status",
    title: "grouptab-batch-title",
    async run() {
      return requireService().currentJob() ?? null;
    },
  },
];

async function startWithConfirm(
  doc: Document,
  l10n: FeatureContext["l10n"],
  ctx: any,
  commandId: string,
): Promise<void> {
  const first = await ctx.execute(commandId, {});
  if (!first.ok) {
    return;
  }
  const value = first.value as any;
  if (!value?.needsConfirm) {
    return;
  }
  const win =
    tabPortRef?.getWindow(ctx.windowId) ?? ((doc.defaultView as Window | null) ?? undefined);
  if (!win) {
    return;
  }
  const result = await openChoiceModal(win, {
    title: l10n.t("grouptab-batch-confirm-title"),
    message: l10n.t("grouptab-batch-confirm-message", { count: value.count }),
    options: [
      { id: "confirm", label: l10n.t("grouptab-batch-confirm-open"), primary: true },
    ],
    cancelLabel: l10n.t("grouptab-action-cancel"),
  });
  if (result?.choice === "confirm") {
    await ctx.execute(commandId, { confirmed: true });
  }
}

const slots: SlotContribution[] = [
  {
    id: "batch-open.slot.panel",
    slot: "hub.panels",
    title: "grouptab-batch-title",
    icon: "stack",
    priority: 28,
    render(ctx) {
      const svc = requireService();
      const doc: Document = ctx.document;
      const l10n = ctx.l10n;
      const details = doc.createElement("details");
      details.className = "gt-details gt-batch";
      const summary = doc.createElement("summary");
      summary.appendChild(el(doc, "span", "gt-summary-label", l10n.t("grouptab-batch-title")));
      details.appendChild(summary);
      const body = el(doc, "div", "gt-details-body");

      const actions = el(doc, "div", "gt-section-actions");
      actions.appendChild(
        button(doc, "gt-btn gt-primary gt-batch-selected", l10n.t("grouptab-batch-open-selected"), () => {
          void startWithConfirm(doc, l10n, ctx, "batch.openSelected");
        }),
      );
      actions.appendChild(
        button(doc, "gt-btn gt-batch-collection", l10n.t("grouptab-batch-open-collection"), () => {
          void startWithConfirm(doc, l10n, ctx, "batch.openCollection");
        }),
      );
      body.appendChild(actions);

      const job = svc.currentJob();
      if (job && job.running) {
        const progress = el(doc, "div", "gt-batch-progress");
        progress.appendChild(
          el(
            doc,
            "div",
            "gt-batch-progress-text",
            `${l10n.t("grouptab-batch-running")} ${l10n.t("grouptab-batch-progress", {
              processed: job.processed,
              total: job.total,
            })}`,
          ),
        );
        const bar = el(doc, "div", "gt-reading-bar");
        const fill = el(doc, "div", "gt-reading-bar-fill");
        fill.style.width = `${job.total ? Math.round((job.processed / job.total) * 100) : 0}%`;
        bar.appendChild(fill);
        progress.appendChild(bar);
        progress.appendChild(
          button(doc, "gt-btn gt-danger gt-batch-cancel", l10n.t("grouptab-batch-cancel"), () => {
            void ctx.execute("batch.cancel", {});
          }),
        );
        body.appendChild(progress);
      }

      details.appendChild(body);
      return details;
    },
  },
];

/**
 * Batch open: open selected library items or the current collection as PDF /
 * note tabs in a new group, with confirmation above a threshold, progress and
 * cancellation. Exposes the `batchOpen` service.
 */
export const batchOpenFeature: FeatureModule = {
  id: "batch-open",
  name: "Batch Open",
  version: "0.1.0",
  requires: ["groups-core"],
  enabledByDefault: true,
  settings: [
    {
      key: "confirmThreshold",
      type: "number",
      default: 20,
      label: "grouptab-batch-confirm-title",
    },
  ],
  commands,
  slots,
  setup(ctx: FeatureContext) {
    const groups = ctx.services.get<GroupsService>("groups");
    const tabPort = ctx.services.get<TabPort>("tabPort");
    const itemPort = ctx.services.get<ItemPort>("itemPort");
    const library = ctx.services.get<LibraryPort>("libraryPort");
    tabPortRef = tabPort;
    const ui = ctx.services.tryGet<UiContext>("ui") ?? ctx.ui;
    service = new BatchOpenService({
      library,
      groups,
      tabPort,
      itemPort,
      logger: ctx.logger,
      l10n: ctx.l10n,
      threshold: () => {
        const value = Number(ctx.settings.get("confirmThreshold"));
        return Number.isFinite(value) && value > 0 ? value : 20;
      },
      onChange: () => ui.refresh(),
    });
    const svc = service;
    ctx.services.provide("batchOpen", svc);
    ctx.disposables.addFn(() => {
      if (service === svc) {
        service = undefined;
      }
    });
    ctx.logger.info("feature.setup", "batch-open ready", {
      threshold: Number(ctx.settings.get("confirmThreshold")) || 20,
    });
  },
};
