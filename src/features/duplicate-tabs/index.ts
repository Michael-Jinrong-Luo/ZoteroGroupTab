import type {
  CommandContribution,
  FeatureContext,
  FeatureModule,
  SlotContribution,
  UiContext,
} from "../../kernel/contracts";
import type { ItemPort, TabPort } from "../../core/ports";
import type { GroupsService } from "../groups-core/types";
import { DuplicateTabsService } from "./service";

let service: DuplicateTabsService | undefined;

function requireService(): DuplicateTabsService {
  if (!service) {
    throw new Error("duplicate-tabs service is not ready");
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

const commands: CommandContribution[] = [
  {
    id: "duplicates.scan",
    title: "grouptab-duplicates-title",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      if (!windowId) {
        throw new Error("windowId is required");
      }
      const groups = requireService().scan(windowId);
      ctx.logger.debug("duplicates.scanned", "Scanned duplicate tabs", {
        windowId,
        groups: groups.length,
      });
      return { windowId, groups };
    },
  },
  {
    id: "duplicates.keepOne",
    title: "grouptab-duplicates-keep-one",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      const itemID = Number(args?.itemID);
      if (!windowId || !Number.isFinite(itemID)) {
        throw new Error("windowId and itemID are required");
      }
      const result = await requireService().keepOne(windowId, itemID);
      const ui = ctx.services.tryGet<UiContext>("ui");
      if (result.closed > 0) {
        ui?.toast(ctx.l10n.t("grouptab-duplicates-closed", { count: result.closed }), "info");
      }
      if (result.skipped > 0) {
        ui?.toast(ctx.l10n.t("grouptab-duplicates-skipped", { count: result.skipped }), "warn");
      }
      ui?.refresh();
      return result;
    },
  },
  {
    id: "duplicates.keep",
    title: "grouptab-duplicates-keep-one",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      const itemID = Number(args?.itemID);
      const tabId = String(args?.tabId ?? "");
      if (!windowId || !Number.isFinite(itemID) || !tabId) {
        throw new Error("windowId, itemID and tabId are required");
      }
      const result = await requireService().keep(windowId, itemID, tabId);
      const ui = ctx.services.tryGet<UiContext>("ui");
      if (result.closed > 0) {
        ui?.toast(ctx.l10n.t("grouptab-duplicates-closed", { count: result.closed }), "info");
      }
      if (result.skipped > 0) {
        ui?.toast(ctx.l10n.t("grouptab-duplicates-skipped", { count: result.skipped }), "warn");
      }
      ui?.refresh();
      return result;
    },
  },
  {
    id: "duplicates.moveTogether",
    title: "grouptab-duplicates-move",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      const itemID = Number(args?.itemID);
      const groupId = String(args?.groupId ?? "");
      if (!windowId || !Number.isFinite(itemID) || !groupId) {
        throw new Error("windowId, itemID and groupId are required");
      }
      const groups = ctx.services.get<GroupsService>("groups");
      if (!groups.getGroup(groupId)) {
        throw new Error("Unknown group");
      }
      const result = await requireService().moveTogether(windowId, itemID, groupId);
      const ui = ctx.services.tryGet<UiContext>("ui");
      if (result.bound > 0) {
        ui?.toast(ctx.l10n.t("grouptab-duplicates-moved", { count: result.bound }), "info");
      }
      if (result.skipped > 0) {
        ui?.toast(ctx.l10n.t("grouptab-duplicates-skipped", { count: result.skipped }), "warn");
      }
      ui?.refresh();
      return result;
    },
  },
  {
    id: "duplicates.dismiss",
    title: "grouptab-duplicates-keep-all",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      const itemID = Number(args?.itemID);
      if (!windowId || !Number.isFinite(itemID)) {
        throw new Error("windowId and itemID are required");
      }
      requireService().dismiss(windowId, itemID);
      const ui = ctx.services.tryGet<UiContext>("ui");
      ui?.toast(ctx.l10n.t("grouptab-duplicates-dismissed"), "info");
      ui?.refresh();
      return true;
    },
  },
];

const slots: SlotContribution[] = [
  {
    id: "duplicate-tabs.slot.panel",
    slot: "hub.panels",
    title: "grouptab-duplicates-title",
    icon: "copy",
    priority: 25,
    render(ctx) {
      const svc = requireService();
      const doc: Document = ctx.document;
      const l10n = ctx.l10n;
      const windowId = ctx.windowId as string;
      const groups = svc.scan(windowId);
      if (!groups.length) {
        return null;
      }
      const allGroups = (ctx.snapshot?.groups ?? []) as Array<{ group: { id: string; name: string } }>;
      const details = doc.createElement("details");
      details.className = "gt-details gt-duplicates";
      const summary = doc.createElement("summary");
      summary.appendChild(el(doc, "span", "gt-summary-label", l10n.t("grouptab-duplicates-title")));
      summary.appendChild(el(doc, "span", "gt-section-count", String(groups.length)));
      details.appendChild(summary);
      const body = el(doc, "div", "gt-details-body");
      const list = el(doc, "div", "gt-dup-list");

      for (const group of groups) {
        const row = el(doc, "div", "gt-dup-row");
        row.setAttribute("data-item-id", String(group.itemID));
        const main = el(doc, "div", "gt-dup-main");
        main.appendChild(el(doc, "div", "gt-dup-title", group.title));
        main.appendChild(
          el(
            doc,
            "div",
            "gt-dup-meta",
            l10n.t("grouptab-duplicates-count", { count: group.tabs.length }),
          ),
        );
        row.appendChild(main);

        const actions = el(doc, "div", "gt-dup-actions");
        actions.appendChild(
          button(doc, "gt-btn gt-dup-keep-one", l10n.t("grouptab-duplicates-keep-one"), () => {
            void ctx.execute("duplicates.keepOne", { itemID: group.itemID });
          }),
        );
        if (allGroups.length) {
          const target = doc.createElement("select");
          target.className = "gt-select gt-dup-target";
          target.title = l10n.t("grouptab-duplicates-target");
          for (const view of allGroups) {
            const option = doc.createElement("option");
            option.value = view.group.id;
            option.textContent = view.group.name;
            target.appendChild(option);
          }
          actions.appendChild(target);
          actions.appendChild(
            button(doc, "gt-btn gt-dup-move", l10n.t("grouptab-duplicates-move"), () => {
              void ctx.execute("duplicates.moveTogether", {
                itemID: group.itemID,
                groupId: target.value,
              });
            }),
          );
        }
        actions.appendChild(
          button(doc, "gt-btn gt-dup-dismiss", l10n.t("grouptab-duplicates-keep-all"), () => {
            void ctx.execute("duplicates.dismiss", { itemID: group.itemID });
          }),
        );
        row.appendChild(actions);
        list.appendChild(row);
      }
      body.appendChild(list);
      details.appendChild(body);
      return details;
    },
  },
];

/**
 * Duplicate tabs: detects tabs that show the same item in a window and offers
 * keep-one / move-together / keep-all actions from the panel section.
 */
export const duplicateTabsFeature: FeatureModule = {
  id: "duplicate-tabs",
  name: "Duplicate Tabs",
  version: "0.1.0",
  requires: ["groups-core"],
  enabledByDefault: true,
  commands,
  slots,
  events: [
    {
      event: "window:unloaded",
      type: "on",
      handler: (payload: any) => {
        if (payload?.windowId) {
          service?.clearWindow(payload.windowId);
        }
      },
    },
  ],
  setup(ctx: FeatureContext) {
    const groups = ctx.services.get<GroupsService>("groups");
    const tabPort = ctx.services.get<TabPort>("tabPort");
    const itemPort = ctx.services.get<ItemPort>("itemPort");
    service = new DuplicateTabsService({
      groups,
      tabPort,
      itemPort,
      logger: ctx.logger,
    });
    const svc = service;
    ctx.services.provide("duplicates", svc);
    ctx.disposables.addFn(() => {
      if (service === svc) {
        service = undefined;
      }
    });
    ctx.logger.info("feature.setup", "duplicate-tabs ready");
  },
};
