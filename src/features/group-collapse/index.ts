import type {
  CommandContribution,
  FeatureContext,
  FeatureModule,
  MenuContribution,
  UiContext,
} from "../../kernel/contracts";
import type { GroupsService } from "../groups-core/types";
import {
  CollapseController,
  isCollapseMode,
  type CollapseService,
} from "./service";

let controller: CollapseController | undefined;

function requireController(): CollapseController {
  if (!controller) {
    throw new Error("group-collapse service is not ready");
  }
  return controller;
}

function getGroups(ctx: { services: { get<T>(id: string): T } }): GroupsService {
  return ctx.services.get<GroupsService>("groups");
}

const commands: CommandContribution[] = [
  {
    id: "group.toggleCollapse",
    title: "grouptab-group-collapse",
    async run(args, ctx) {
      const ctrl = requireController();
      const groups = getGroups(ctx);
      const groupId = String(args?.groupId ?? "");
      const group = groups.getGroup(groupId);
      if (!group) {
        throw new Error("Unknown group");
      }
      if (ctrl.effectiveMode() === "off") {
        return { collapsed: group.collapsed, changed: false };
      }
      const next = args?.collapsed === undefined ? !group.collapsed : Boolean(args.collapsed);
      if (next === group.collapsed) {
        return { collapsed: next, changed: false };
      }
      await groups.updateGroup(groupId, { collapsed: next });
      ctrl.refresh();
      ctx.logger.info("collapse.toggled", "Group collapse changed", {
        groupId,
        collapsed: next,
        mode: ctrl.effectiveMode(),
      });
      return { collapsed: next, changed: true };
    },
  },
  {
    id: "collapse.setMode",
    title: "grouptab-collapse-mode",
    async run(args, ctx) {
      const ctrl = requireController();
      const mode = args?.mode;
      if (!isCollapseMode(mode)) {
        throw new Error(`Invalid collapse mode: ${String(mode)}`);
      }
      ctrl.setMode(mode);
      const effective = ctrl.effectiveMode();
      const ui = ctx.services.tryGet<UiContext>("ui");
      ui?.toast(
        ctx.l10n.t("grouptab-collapse-mode-changed", {
          mode: ctx.l10n.t(`grouptab-collapse-mode-${mode}`),
        }),
        "info",
      );
      return { mode, effective };
    },
  },
  {
    id: "group.expandSolo",
    title: "grouptab-group-expand-solo",
    async run(args, ctx) {
      const ctrl = requireController();
      const groups = getGroups(ctx);
      const windowId = args?.windowId ?? ctx.windowId;
      const groupId = String(args?.groupId ?? "");
      if (!groups.getGroup(groupId)) {
        throw new Error("Unknown group");
      }
      if (!windowId || ctrl.effectiveMode() === "off") {
        return { expanded: groupId, collapsed: 0, changed: false };
      }
      let collapsed = 0;
      for (const view of groups.getWindowSnapshot(windowId).groups) {
        const target = view.group.id === groupId;
        const next = !target;
        if (view.group.collapsed === next) {
          continue;
        }
        await groups.updateGroup(view.group.id, { collapsed: next });
        if (!target) {
          collapsed += 1;
        }
      }
      ctrl.refresh();
      ctx.logger.info("collapse.solo_expanded", "Only one group expanded", {
        groupId,
        collapsedOthers: collapsed,
      });
      return { expanded: groupId, collapsed, changed: true };
    },
  },
  {
    id: "group.collapseAll",
    title: "grouptab-group-collapse",
    palette: true,
    async run(args, ctx) {
      const ctrl = requireController();
      const groups = getGroups(ctx);
      const windowId = args?.windowId ?? ctx.windowId;
      if (!windowId) {
        return { changed: 0 };
      }
      if (ctrl.effectiveMode() === "off") {
        return { changed: 0 };
      }
      let changed = 0;
      for (const view of groups.getWindowSnapshot(windowId).groups) {
        if (view.group.collapsed) {
          continue;
        }
        await groups.updateGroup(view.group.id, { collapsed: true });
        changed += 1;
      }
      ctrl.refresh();
      return { changed };
    },
  },
  {
    id: "group.expandAll",
    title: "grouptab-group-expand",
    palette: true,
    async run(args, ctx) {
      const ctrl = requireController();
      const groups = getGroups(ctx);
      const windowId = args?.windowId ?? ctx.windowId;
      if (!windowId) {
        return { changed: 0 };
      }
      let changed = 0;
      for (const view of groups.getWindowSnapshot(windowId).groups) {
        if (!view.group.collapsed) {
          continue;
        }
        await groups.updateGroup(view.group.id, { collapsed: false });
        changed += 1;
      }
      ctrl.refresh();
      return { changed };
    },
  },
];

const menus: MenuContribution[] = [
  {
    id: "group-collapse.menu.collapse",
    surface: "group",
    label: "grouptab-group-collapse",
    commandId: "group.toggleCollapse",
    args: (context) => ({ groupId: context.groupId, collapsed: true }),
    when: (context) => !context.group?.collapsed,
    priority: 75,
  },
  {
    id: "group-collapse.menu.expand",
    surface: "group",
    label: "grouptab-group-expand",
    commandId: "group.toggleCollapse",
    args: (context) => ({ groupId: context.groupId, collapsed: false }),
    when: (context) => Boolean(context.group?.collapsed),
    priority: 75,
  },
  {
    id: "group-collapse.menu.expandSolo",
    surface: "group",
    label: "grouptab-group-expand-solo",
    commandId: "group.expandSolo",
    when: (context) => Boolean(context.group?.collapsed),
    priority: 74,
  },
];



export const groupCollapseFeature: FeatureModule = {
  id: "group-collapse",
  name: "Group Collapse",
  version: "0.1.0",
  requires: ["groups-core"],
  enabledByDefault: true,
  settings: [
    {
      key: "mode",
      type: "enum",
      default: "auto",
      label: "grouptab-collapse-mode",
      description: "grouptab-collapse-degraded",
      options: [
        { value: "auto", label: "grouptab-collapse-mode-auto" },
        { value: "native", label: "grouptab-collapse-mode-native" },
        { value: "panel", label: "grouptab-collapse-mode-panel" },
        { value: "off", label: "grouptab-collapse-mode-off" },
      ],
    },
  ],
  commands,
  menus,
  setup(ctx: FeatureContext) {
    const groups = ctx.services.get<GroupsService>("groups");
    const tabPort = ctx.services.get<import("../../core/ports").TabPort>("tabPort");
    controller = new CollapseController({
      groups,
      tabPort,
      settings: ctx.settings,
      capabilities: ctx.capabilities,
      logger: ctx.logger,
      l10n: ctx.l10n,
      ui: ctx.ui,
    });
    ctx.services.provide<CollapseService>("collapse", controller);
    ctx.disposables.addFn(() => {
      controller?.dispose();
      controller = undefined;
    });
    // Apply immediately for groups that were already collapsed at startup.
    controller.refresh();
    ctx.logger.info("feature.setup", "group-collapse ready", {
      mode: controller.getMode(),
      effective: controller.effectiveMode(),
    });
  },
};
