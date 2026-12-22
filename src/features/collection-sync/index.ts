import type {
  CommandContribution,
  FeatureContext,
  FeatureModule,
  MenuContribution,
  SlotContribution,
  UiContext,
} from "../../kernel/contracts";
import type { ItemPort, LibraryPort, TabPort } from "../../core/ports";
import type { GroupsService } from "../groups-core/types";
import { openChoiceModal } from "../../ui/modal";
import {
  CollectionSyncService,
  DEFAULT_COLLECTION_SYNC_DATA,
  isCollectionConfirm,
  type CollectionLink,
  type CollectionSyncData,
} from "./service";

let service: CollectionSyncService | undefined;
let tabPortRef: TabPort | undefined;
let groupsRef: GroupsService | undefined;
let l10nRef: FeatureContext["l10n"] | undefined;
let uiRef: UiContext | undefined;
let scheduleAuto: (() => void) | undefined;

function requireService(): CollectionSyncService {
  if (!service) {
    throw new Error("collection-sync service is not ready");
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
    id: "collectionSync.link",
    title: "grouptab-collection-sync-link",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      const groupId = String(args?.groupId ?? "");
      if (!groupId) {
        throw new Error("groupId is required");
      }
      const library = ctx.services.get<LibraryPort>("libraryPort");
      const ui = ctx.services.tryGet<UiContext>("ui");
      let collectionID: number | undefined;
      if (args?.collectionID !== undefined && Number.isFinite(Number(args.collectionID))) {
        collectionID = Number(args.collectionID);
      } else if (windowId) {
        const selected = await library.getSelectedCollection(windowId);
        if (!selected) {
          ui?.toast(ctx.l10n.t("grouptab-collection-sync-no-collection"), "warn");
          return null;
        }
        collectionID = selected.id;
      }
      if (collectionID === undefined) {
        throw new Error("collectionID is required");
      }
      const link = await requireService().link(groupId, collectionID);
      ui?.toast(
        ctx.l10n.t("grouptab-collection-sync-linked-toast", {
          name: link.collectionName ?? `#${link.collectionID}`,
        }),
        "info",
      );
      ui?.refresh();
      scheduleAuto?.();
      return link;
    },
  },
  {
    id: "collectionSync.unlink",
    title: "grouptab-collection-sync-unlink",
    async run(args, ctx) {
      const ok = await requireService().unlink(String(args?.groupId ?? ""));
      const ui = ctx.services.tryGet<UiContext>("ui");
      if (ok) {
        ui?.toast(ctx.l10n.t("grouptab-collection-sync-unlinked-toast"), "info");
      }
      ui?.refresh();
      return ok;
    },
  },
  {
    id: "collectionSync.list",
    title: "grouptab-collection-sync-title",
    async run() {
      return requireService().list();
    },
  },
  {
    id: "collectionSync.pushGroup",
    title: "grouptab-collection-sync-push",
    async run(args, ctx) {
      const groupId = String(args?.groupId ?? "");
      if (!groupId) {
        throw new Error("groupId is required");
      }
      const ui = ctx.services.tryGet<UiContext>("ui");
      let outcome;
      try {
        outcome = await requireService().pushGroup(groupId, {
          confirmed: args?.confirmed === true,
        });
      } catch (error) {
        ui?.toast(ctx.l10n.t("grouptab-collection-sync-failed-toast"), "error");
        throw error;
      }
      if (isCollectionConfirm(outcome)) {
        return outcome;
      }
      ui?.toast(
        ctx.l10n.t(
          outcome.mode === "create"
            ? "grouptab-collection-sync-created-toast"
            : "grouptab-collection-sync-updated-toast",
          { count: outcome.added },
        ),
        "info",
      );
      ui?.refresh();
      scheduleAuto?.();
      return outcome;
    },
  },
  {
    id: "collectionSync.pushWithConfirm",
    title: "grouptab-collection-sync-push",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      const groupId = String(args?.groupId ?? "");
      if (!groupId) {
        throw new Error("groupId is required");
      }
      const svc = requireService();
      const ui = ctx.services.tryGet<UiContext>("ui");
      let outcome;
      try {
        outcome = await svc.pushGroup(groupId, { confirmed: false });
      } catch (error) {
        ui?.toast(ctx.l10n.t("grouptab-collection-sync-failed-toast"), "error");
        throw error;
      }
      if (!isCollectionConfirm(outcome)) {
        return outcome;
      }
      const win = windowId ? tabPortRef?.getWindow(windowId) : undefined;
      if (!win) {
        return outcome;
      }
      const isCreate = outcome.mode === "create";
      const result = await openChoiceModal(win, {
        title: ctx.l10n.t(
          isCreate
            ? "grouptab-collection-sync-confirm-create-title"
            : "grouptab-collection-sync-confirm-update-title",
        ),
        message: ctx.l10n.t(
          isCreate
            ? "grouptab-collection-sync-confirm-create-message"
            : "grouptab-collection-sync-confirm-update-message",
          { name: outcome.collectionName, count: outcome.count },
        ),
        options: [
          {
            id: "confirm",
            label: ctx.l10n.t("grouptab-collection-sync-confirm"),
            primary: true,
          },
        ],
        cancelLabel: ctx.l10n.t("grouptab-action-cancel"),
      });
      if (result?.choice !== "confirm") {
        return outcome;
      }
      let done;
      try {
        done = await svc.pushGroup(groupId, { confirmed: true });
      } catch (error) {
        ui?.toast(ctx.l10n.t("grouptab-collection-sync-failed-toast"), "error");
        throw error;
      }
      if (!isCollectionConfirm(done)) {
        ui?.toast(
          ctx.l10n.t(
            done.mode === "create"
              ? "grouptab-collection-sync-created-toast"
              : "grouptab-collection-sync-updated-toast",
            { count: done.added },
          ),
          "info",
        );
        ui?.refresh();
        scheduleAuto?.();
      }
      return done;
    },
  },
];

const menus: MenuContribution[] = [
  {
    id: "collection-sync.menu.link",
    surface: "group",
    label: "grouptab-collection-sync-link",
    commandId: "collectionSync.link",
    args: (context) => ({ groupId: context.groupId }),
    when: (context) => Boolean(context.groupId) && !service?.getByGroup(context.groupId),
    priority: 65,
  },
  {
    id: "collection-sync.menu.create",
    surface: "group",
    label: "grouptab-collection-sync-create",
    commandId: "collectionSync.pushWithConfirm",
    args: (context) => ({ groupId: context.groupId }),
    when: (context) => Boolean(context.groupId) && !service?.getByGroup(context.groupId),
    priority: 64,
  },
  {
    id: "collection-sync.menu.push",
    surface: "group",
    label: "grouptab-collection-sync-push",
    commandId: "collectionSync.pushWithConfirm",
    args: (context) => ({ groupId: context.groupId }),
    when: (context) => Boolean(context.groupId) && Boolean(service?.getByGroup(context.groupId)),
    priority: 65,
  },
  {
    id: "collection-sync.menu.unlink",
    surface: "group",
    label: "grouptab-collection-sync-unlink",
    commandId: "collectionSync.unlink",
    args: (context) => ({ groupId: context.groupId }),
    when: (context) => Boolean(context.groupId) && Boolean(service?.getByGroup(context.groupId)),
    priority: 64,
  },
];

async function pushWithConfirm(
  doc: Document,
  l10n: FeatureContext["l10n"],
  ctx: any,
): Promise<void> {
  const first = await ctx.execute("collectionSync.pushGroup", {});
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
  const isCreate = value.mode === "create";
  const result = await openChoiceModal(win, {
    title: l10n.t(
      isCreate
        ? "grouptab-collection-sync-confirm-create-title"
        : "grouptab-collection-sync-confirm-update-title",
    ),
    message: l10n.t(
      isCreate
        ? "grouptab-collection-sync-confirm-create-message"
        : "grouptab-collection-sync-confirm-update-message",
      { name: value.collectionName, count: value.count },
    ),
    options: [
      {
        id: "confirm",
        label: l10n.t("grouptab-collection-sync-confirm"),
        primary: true,
      },
    ],
    cancelLabel: l10n.t("grouptab-action-cancel"),
  });
  if (result?.choice === "confirm") {
    await ctx.execute("collectionSync.pushGroup", { confirmed: true });
  }
}

const slots: SlotContribution[] = [
  {
    id: "collection-sync.slot.group",
    slot: "panel.group.sections",
    priority: 65,
    render(ctx) {
      const svc = requireService();
      const doc: Document = ctx.document;
      const l10n = ctx.l10n;
      const link = svc.getByGroup(ctx.group.id);
      // Unlinked groups stay clean: actions live in the group context menu.
      if (!link) {
        return null;
      }
      const row = el(doc, "div", "gt-collection-sync");
      row.setAttribute("data-collection-id", String(link.collectionID));
      const name = link.collectionName ?? `#${link.collectionID}`;
      row.appendChild(
        el(doc, "span", "gt-collection-sync-name", l10n.t("grouptab-collection-sync-linked", { name })),
      );
      row.appendChild(
        button(doc, "gt-btn gt-collection-sync-push", l10n.t("grouptab-collection-sync-push"), () => {
          void ctx.execute("collectionSync.pushWithConfirm", {});
        }),
      );
      row.appendChild(
        button(doc, "gt-btn gt-danger gt-collection-sync-unlink", l10n.t("grouptab-collection-sync-unlink"), () => {
          void ctx.execute("collectionSync.unlink", {});
        }),
      );
      return row;
    },
  },
];

/**
 * Collection sync: link groups to Zotero collections (tabs of items in a
 * linked collection auto-join the group), and write a group back to a
 * collection only after explicit confirmation (create or add missing items;
 * adapter rolls back on failure). Exposes the `collectionSync` service.
 */
export const collectionSyncFeature: FeatureModule = {
  id: "collection-sync",
  name: "Collection Sync",
  version: "0.1.0",
  requires: ["groups-core"],
  enabledByDefault: true,
  commands,
  menus,
  slots,
  events: [
    {
      event: "group:deleted",
      type: "on",
      handler: (payload: any) => {
        if (payload?.groupId) {
          void service?.removeForGroup(payload.groupId);
        }
      },
    },
  ],
  setup(ctx: FeatureContext) {
    const groups = ctx.services.get<GroupsService>("groups");
    const tabPort = ctx.services.get<TabPort>("tabPort");
    const itemPort = ctx.services.get<ItemPort>("itemPort");
    const library = ctx.services.get<LibraryPort>("libraryPort");
    const storage = ctx.storage.namespace<CollectionSyncData>("collection-sync", {
      schemaVersion: 1,
      defaultData: DEFAULT_COLLECTION_SYNC_DATA,
    });
    tabPortRef = tabPort;
    groupsRef = groups;
    l10nRef = ctx.l10n;
    uiRef = ctx.services.tryGet<UiContext>("ui") ?? ctx.ui;
    void groupsRef;
    void l10nRef;
    void uiRef;
    service = new CollectionSyncService({
      storage,
      groups,
      tabPort,
      itemPort,
      library,
      logger: ctx.logger,
      l10n: ctx.l10n,
      events: ctx.events,
    });
    const svc = service;
    ctx.services.provide("collectionSync", svc);
    ctx.disposables.addFn(() => {
      if (service === svc) {
        service = undefined;
      }
    });

    // Auto-assign new ungrouped tabs whose item belongs to a linked collection.
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    const evaluate = async (): Promise<void> => {
      if (running || !service) {
        return;
      }
      running = true;
      try {
        for (const ref of tabPort.listWindows()) {
          await service.applyAuto(ref.windowId);
        }
      } catch (error) {
        ctx.logger.warn("collectionSync.auto_failed", "Collection auto-assign evaluation failed", {
          error: String(error),
        });
      } finally {
        running = false;
      }
    };
    const schedule = (): void => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        timer = undefined;
        void evaluate();
      }, 300);
    };
    const sub = tabPort.onTabsChanged(() => schedule());
    scheduleAuto = schedule;
    ctx.disposables.addFn(() => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      sub.dispose();
      if (scheduleAuto === schedule) {
        scheduleAuto = undefined;
      }
    });

    ctx.logger.info("feature.setup", "collection-sync ready", { links: svc.list().length });
  },
};

export type { CollectionLink };
