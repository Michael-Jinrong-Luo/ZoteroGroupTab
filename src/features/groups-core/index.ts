import type { GroupColorToken } from "../../core/domain/types";
import type {
  CommandContribution,
  FeatureContext,
  FeatureModule,
  MenuContribution,
} from "../../kernel/contracts";
import { CommandCancelledError } from "../../kernel/errors";
import type { TabPort } from "../../core/ports";
import { openTextModal } from "../../ui/modal";
import { GroupService } from "./service";
import type { GroupsService } from "./types";

let service: GroupService | undefined;

function requireService(): GroupService {
  if (!service) {
    throw new Error("groups-core service is not ready");
  }
  return service;
}

function command(
  id: string,
  title: string,
  run: CommandContribution["run"],
  extra: Partial<CommandContribution> = {},
): CommandContribution {
  return { id, title, run, ...extra };
}

const commands: CommandContribution[] = [
  command("group.create", "grouptab-panel-new-group", async (args, ctx) => {
    const svc = requireService();
    return svc.createGroup({
      name: args?.name,
      color: args?.color,
      icon: args?.icon,
      description: args?.description,
      windowId: args?.windowId ?? ctx.windowId,
      tabId: args?.tabId,
      tabIds: Array.isArray(args?.tabIds) ? args.tabIds : undefined,
      bindActive: args?.bindActive,
    });
  }),
  command("group.rename", "grouptab-group-rename", async (args) => {
    return requireService().updateGroup(args.groupId, { name: args.name });
  }),
  command("group.renamePrompt", "grouptab-group-rename", async (args, ctx) => {
    const svc = requireService();
    const group = svc.getGroup(args.groupId);
    if (!group) {
      return false;
    }
    const windowId = args?.windowId ?? ctx.windowId;
    const win = windowId
      ? ctx.services.get<TabPort>("tabPort").getWindow(windowId)
      : undefined;
    if (!win) {
      return false;
    }
    const name = await openTextModal(win, {
      title: ctx.l10n.t("grouptab-group-rename"),
      message: ctx.l10n.t("grouptab-rename-message"),
      initialValue: group.name,
      placeholder: ctx.l10n.t("grouptab-rename-placeholder"),
      confirmLabel: ctx.l10n.t("grouptab-action-save"),
      cancelLabel: ctx.l10n.t("grouptab-action-cancel"),
    });
    if (name === null || !name || name === group.name) {
      return false;
    }
    return svc.updateGroup(group.id, { name });
  }),
  command("group.setColor", "grouptab-group-color", async (args) => {
    return requireService().updateGroup(args.groupId, { color: args.color as GroupColorToken });
  }),
  command("group.delete", "grouptab-group-delete", async (args) => {
    await requireService().deleteGroup(args.groupId);
    return true;
  }),
  command("group.close", "grouptab-group-close", async (args, ctx) => {
    const windowId = args?.windowId ?? ctx.windowId;
    if (!windowId) {
      throw new Error("windowId is required");
    }
    return requireService().closeGroup(windowId, args.groupId);
  }),
  command("group.closeOthers", "grouptab-group-close-others", async (args, ctx) => {
    const windowId = args?.windowId ?? ctx.windowId;
    if (!windowId) {
      throw new Error("windowId is required");
    }
    return requireService().closeOtherGroups(windowId, args.groupId);
  }),
  command("group.bindTab", "grouptab-menu-add-to-group", async (args, ctx) => {
    const windowId = args?.windowId ?? ctx.windowId;
    if (!windowId) {
      throw new Error("windowId is required");
    }
    return requireService().bindTab(windowId, args.tabId, args.groupId);
  }),
  command("group.bindTabs", "grouptab-menu-add-to-group", async (args, ctx) => {
    const windowId = args?.windowId ?? ctx.windowId;
    if (!windowId) {
      throw new Error("windowId is required");
    }
    const tabIds = Array.isArray(args?.tabIds) ? args.tabIds.map(String) : [];
    return requireService().bindTabs(windowId, tabIds, args.groupId);
  }),
  command("group.unbindTab", "grouptab-group-unbind", async (args, ctx) => {
    const windowId = args?.windowId ?? ctx.windowId;
    if (!windowId) {
      throw new Error("windowId is required");
    }
    await requireService().unbindTab(windowId, args.tabId, args.reason ?? "manual");
    return true;
  }),
  command("group.unbindTabs", "grouptab-group-unbind", async (args, ctx) => {
    const windowId = args?.windowId ?? ctx.windowId;
    if (!windowId) {
      throw new Error("windowId is required");
    }
    const tabIds = Array.isArray(args?.tabIds) ? args.tabIds.map(String) : [];
    return requireService().unbindTabs(windowId, tabIds, args.reason ?? "manual");
  }),
  command("group.focus", "grouptab-group-focus", async (args, ctx) => {
    const windowId = args?.windowId ?? ctx.windowId;
    if (!windowId) {
      throw new Error("windowId is required");
    }
    await requireService().focusGroup(windowId, args.groupId);
    return true;
  }),
  command("group.move", "grouptab-group-move-up", async (args) => {
    await requireService().reorderGroup(args.groupId, Number(args.delta) < 0 ? -1 : 1);
    return true;
  }),
  command(
    "group.undo",
    "grouptab-group-undo",
    async () => {
      return requireService().undoLast();
    },
    { palette: true },
  ),
  command("ui.setDock", "grouptab-panel-dock", async (args, ctx) => {
    const dock = args?.dock;
    if (dock !== "left" && dock !== "right" && dock !== "bottom") {
      throw new Error(`Invalid dock: ${String(dock)}`);
    }
    const store = ctx.services.get<import("../../kernel/state-store").StateStore>("stateStore");
    store.mutate((draft) => {
      draft.core.ui.panelDock = dock;
    });
    return dock;
  }),
  command("ui.togglePanel", "grouptab-panel-hide", async (args, ctx) => {
    const store = ctx.services.get<import("../../kernel/state-store").StateStore>("stateStore");
    let open = true;
    store.mutate((draft) => {
      open = args?.open === undefined ? !draft.core.ui.panelOpen : Boolean(args.open);
      draft.core.ui.panelOpen = open;
    });
    return open;
  }),
];

const menus: MenuContribution[] = [
  {
    id: "groups-core.menu.focus",
    surface: "group",
    label: "grouptab-group-focus",
    commandId: "group.focus",
    priority: 90,
  },
  {
    id: "groups-core.menu.rename",
    surface: "group",
    label: "grouptab-group-rename",
    commandId: "group.renamePrompt",
    priority: 85,
  },
  {
    id: "groups-core.menu.moveUp",
    surface: "group",
    label: "grouptab-group-move-up",
    commandId: "group.move",
    args: (context) => ({ groupId: context.groupId, delta: -1 }),
    priority: 80,
  },
  {
    id: "groups-core.menu.moveDown",
    surface: "group",
    label: "grouptab-group-move-down",
    commandId: "group.move",
    args: (context) => ({ groupId: context.groupId, delta: 1 }),
    priority: 79,
  },
  {
    id: "groups-core.menu.close",
    surface: "group",
    label: "grouptab-group-close",
    commandId: "group.close",
    separatorBefore: true,
    priority: 60,
  },
  {
    id: "groups-core.menu.closeOthers",
    surface: "group",
    label: "grouptab-group-close-others",
    commandId: "group.closeOthers",
    priority: 55,
  },
  {
    id: "groups-core.menu.delete",
    surface: "group",
    label: "grouptab-group-delete",
    commandId: "group.delete",
    danger: true,
    separatorBefore: true,
    priority: 10,
  },
  {
    id: "groups-core.menu.unbindTab",
    surface: "tab",
    label: "grouptab-tab-remove",
    commandId: "group.unbindTab",
    priority: 50,
    when: (context) => Boolean(context.binding),
  },
];

export const groupsCoreFeature: FeatureModule = {
  id: "groups-core",
  name: "Groups Core",
  version: "0.1.0",
  protected: true,
  enabledByDefault: true,
  commands,
  menus,
  events: [
    {
      event: "app:ready",
      type: "on",
      handler: async () => {
        await service?.reconcileAll();
      },
    },
    {
      event: "window:loaded",
      type: "on",
      handler: async (payload: any) => {
        const windowId = payload?.windowId;
        if (!windowId) {
          return;
        }
        setTimeout(() => {
          void service?.reconcileWindow(windowId).catch(() => undefined);
        }, 300);
      },
    },
  ],
  async setup(ctx: FeatureContext): Promise<void> {
    const stateStore = ctx.services.get<import("../../kernel/state-store").StateStore>("stateStore");
    const tabPort = ctx.services.get<import("../../core/ports").TabPort>("tabPort");
    const events = ctx.services.get<import("../../kernel/event-bus").EventBus>("eventBus");
    service = new GroupService({
      stateStore,
      tabPort,
      events,
      logger: ctx.logger,
      l10n: ctx.l10n,
    });
    ctx.services.provide<GroupsService>("groups", service);
    ctx.disposables.addFn(() => {
      service?.dispose();
      service = undefined;
    });
    ctx.logger.info("feature.setup", "groups-core ready");
  },
};
