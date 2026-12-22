import type {
  CommandResult,
  FeatureContext,
  FeatureModule,
} from "../../kernel/contracts";
import type { Registry } from "../../kernel/registry";
import type { TabPort } from "../../core/ports";
import type { SelectionService } from "../../core/selection";
import type {
  NativeMenuAdapter,
  NativeMenuContext,
  NativeMenuItemSpec,
} from "../../infrastructure/zotero/zotero-menu-adapter";
import type { AppInfo } from "../diagnostics";
import type { GroupsService } from "../groups-core/types";
import {
  TAB_MENU_ID,
  buildAddToGroupItems,
  resolveTabMenuInfo,
  type TabMenuInfo,
} from "./service";

interface TabMenuDeps {
  groups: GroupsService;
  tabPort: TabPort;
  selection?: SelectionService;
  hasCommand: (commandId: string) => boolean;
  l10n: FeatureContext["l10n"];
  ui: FeatureContext["ui"];
  logger: FeatureContext["logger"];
}

function buildItems(deps: TabMenuDeps): NativeMenuItemSpec[] {
  const { groups, tabPort, selection, hasCommand, l10n, ui, logger } = deps;
  const resolve = (ctx: NativeMenuContext): TabMenuInfo =>
    resolveTabMenuInfo(groups, tabPort, ctx, selection);

  const report = (action: string, result: CommandResult): boolean => {
    if (result.ok) {
      return true;
    }
    if (result.cancelled) {
      // group-lock already shows its own notice when it blocks an action.
      const lockedReason = l10n.t("grouptab-reason-group-locked");
      if (result.reason && result.reason !== lockedReason) {
        ui.toast(l10n.t("grouptab-error-cancelled", { reason: result.reason }), "warn");
      }
      logger.info("tabmenu.cancelled", "Tab menu action cancelled", {
        action,
        reason: result.reason ?? null,
      });
      return false;
    }
    const reason = result.error ?? "";
    logger.warn("tabmenu.failed", "Tab menu action failed", { action, error: reason });
    ui.toast(l10n.t("grouptab-error-command-failed", { reason }), "error");
    return false;
  };

  const execute = async (
    action: string,
    commandId: string,
    args: Record<string, unknown>,
  ): Promise<CommandResult> => {
    const result = await ui.execute(commandId, args);
    report(action, result);
    return result;
  };

  const clearSelectionIfMulti = (info: TabMenuInfo): void => {
    if (info.windowId && info.targetIds.length > 1) {
      selection?.clear(info.windowId);
    }
  };

  const allTargetsInGroup = (info: TabMenuInfo, groupId: string): boolean =>
    info.targetIds.length > 0 &&
    info.targetIds.every((tabId) => info.boundGroupByTab[tabId] === groupId);

  const lockedTargets = (info: TabMenuInfo, tabIds: string[]): boolean => {
    const lockedIds = new Set(
      info.groups.filter((view) => view.group.locked).map((view) => view.group.id),
    );
    return tabIds.some((tabId) => {
      const groupId = info.boundGroupByTab[tabId];
      return Boolean(groupId && lockedIds.has(groupId));
    });
  };

  const notifyLocked = (): void => {
    ui.toast(l10n.t("grouptab-group-locked-notice"), "warn");
  };

  const boundGroupView = (info: TabMenuInfo) => {
    const tabId = info.tabId;
    if (!tabId) {
      return undefined;
    }
    const groupId = info.boundGroupByTab[tabId];
    if (!groupId) {
      return undefined;
    }
    return info.groups.find((view) => view.group.id === groupId);
  };

  const bindFromMenu = (info: TabMenuInfo, groupId: string): void => {
    if (!info.windowId || !info.targetIds.length) {
      return;
    }
    void (async () => {
      // Clicking the group the tab(s) already belong to focuses that group.
      if (allTargetsInGroup(info, groupId)) {
        await execute("focus", "group.focus", { windowId: info.windowId, groupId });
        return;
      }
      const args: Record<string, unknown> = {
        windowId: info.windowId,
        groupId,
      };
      const commandId = info.targetIds.length > 1 ? "group.bindTabs" : "group.bindTab";
      if (info.targetIds.length > 1) {
        args.tabIds = info.targetIds;
      } else {
        args.tabId = info.targetIds[0];
      }
      const result = await execute("bind", commandId, args);
      if (result.ok) {
        clearSelectionIfMulti(info);
      }
    })();
  };

  const createFromTargets = (info: TabMenuInfo): void => {
    if (!info.windowId || !info.groupable || !info.targetIds.length) {
      return;
    }
    const windowId = info.windowId;
    const targetIds = [...info.targetIds];
    const boundTargets = targetIds.filter((tabId) => Boolean(info.boundGroupByTab[tabId]));
    if (lockedTargets(info, boundTargets)) {
      notifyLocked();
      logger.info("tabmenu.cancelled", "New group blocked by locked group", {
        action: "create",
      });
      return;
    }
    void (async () => {
      if (boundTargets.length) {
        const unbound = await execute(
          "unbind",
          targetIds.length > 1 ? "group.unbindTabs" : "group.unbindTab",
          targetIds.length > 1
            ? { windowId, tabIds: boundTargets, reason: "new-group" }
            : { windowId, tabId: boundTargets[0], reason: "new-group" },
        );
        if (!unbound.ok) {
          return;
        }
      }
      const created = await execute("create", "group.create", {
        windowId,
        tabIds: targetIds,
        bindActive: false,
      });
      if (created.ok) {
        clearSelectionIfMulti(info);
      }
    })();
  };

  const removeFromTargets = (info: TabMenuInfo): void => {
    if (!info.windowId) {
      return;
    }
    const boundTargets = info.targetIds.filter((tabId) => Boolean(info.boundGroupByTab[tabId]));
    if (!boundTargets.length) {
      return;
    }
    if (lockedTargets(info, boundTargets)) {
      notifyLocked();
      logger.info("tabmenu.cancelled", "Remove blocked by locked group", {
        action: "unbind",
      });
      return;
    }
    void (async () => {
      const result = await execute(
        "unbind",
        boundTargets.length > 1 ? "group.unbindTabs" : "group.unbindTab",
        boundTargets.length > 1
          ? { windowId: info.windowId, tabIds: boundTargets, reason: "menu" }
          : { windowId: info.windowId, tabId: boundTargets[0], reason: "menu" },
      );
      if (result.ok) {
        clearSelectionIfMulti(info);
      }
    })();
  };

  const setLabel = (ctx: NativeMenuContext, label: string): void => {
    ctx.menuElem?.setAttribute?.("label", label);
  };

  return [
    {
      type: "separator",
      onShowing(_event, ctx) {
        ctx.setVisible?.(resolve(ctx).groupable);
      },
    },
    {
      type: "submenu",
      l10nId: "grouptab-menu-add-to-group",
      label: l10n.t("grouptab-menu-add-to-group"),
      onShowing(_event, ctx) {
        const info = resolve(ctx);
        ctx.setVisible?.(info.groupable);
        if (!info.groupable) {
          return;
        }
        setLabel(
          ctx,
          info.targetIds.length > 1
            ? l10n.t("grouptab-menu-add-to-group-many", { count: info.targetIds.length })
            : l10n.t("grouptab-menu-add-to-group"),
        );
      },
      children(ctx) {
        const info = resolve(ctx);
        return buildAddToGroupItems(
          info,
          (groupId) => {
            bindFromMenu(info, groupId);
          },
          l10n,
          () => createFromTargets(info),
        );
      },
    },
    {
      type: "menuitem",
      l10nId: "grouptab-menu-new-group-from-tab",
      label: l10n.t("grouptab-menu-new-group-from-tab"),
      onShowing(_event, ctx) {
        const info = resolve(ctx);
        ctx.setVisible?.(info.groupable);
        if (!info.groupable) {
          return;
        }
        setLabel(
          ctx,
          info.targetIds.length > 1
            ? l10n.t("grouptab-menu-new-group-from-tab-many", {
                count: info.targetIds.length,
              })
            : l10n.t("grouptab-menu-new-group-from-tab"),
        );
      },
      onCommand(_event, ctx) {
        const info = resolve(ctx);
        if (info.groupable) {
          createFromTargets(info);
        }
      },
    },
    {
      type: "menuitem",
      l10nId: "grouptab-menu-remove-from-group",
      label: l10n.t("grouptab-menu-remove-from-group"),
      onShowing(_event, ctx) {
        const info = resolve(ctx);
        const bound = info.targetIds.filter((tabId) => Boolean(info.boundGroupByTab[tabId]));
        ctx.setVisible?.(info.groupable && bound.length > 0);
        if (!info.groupable || !bound.length) {
          return;
        }
        setLabel(
          ctx,
          bound.length > 1
            ? l10n.t("grouptab-menu-remove-from-group-many", { count: bound.length })
            : l10n.t("grouptab-menu-remove-from-group"),
        );
      },
      onCommand(_event, ctx) {
        removeFromTargets(resolve(ctx));
      },
    },
    {
      type: "menuitem",
      l10nId: "grouptab-group-collapse",
      label: l10n.t("grouptab-group-collapse"),
      onShowing(_event, ctx) {
        const info = resolve(ctx);
        const view = boundGroupView(info);
        const visible = Boolean(view && hasCommand("group.toggleCollapse"));
        ctx.setVisible?.(visible);
        if (visible && view) {
          setLabel(
            ctx,
            l10n.t(view.group.collapsed ? "grouptab-group-expand" : "grouptab-group-collapse"),
          );
        }
      },
      onCommand(_event, ctx) {
        const info = resolve(ctx);
        const view = boundGroupView(info);
        if (!info.windowId || !view) {
          return;
        }
        void execute("collapse", "group.toggleCollapse", {
          windowId: info.windowId,
          groupId: view.group.id,
          collapsed: !view.group.collapsed,
        });
      },
    },
    {
      type: "menuitem",
      l10nId: "grouptab-menu-focus-group",
      label: l10n.t("grouptab-menu-focus-group"),
      onShowing(_event, ctx) {
        const info = resolve(ctx);
        ctx.setVisible?.(Boolean(boundGroupView(info)));
      },
      onCommand(_event, ctx) {
        const info = resolve(ctx);
        const view = boundGroupView(info);
        if (!info.windowId || !view) {
          return;
        }
        void execute("focus", "group.focus", {
          windowId: info.windowId,
          groupId: view.group.id,
        });
      },
    },
    {
      type: "menuitem",
      l10nId: "grouptab-tab-close-many",
      label: l10n.t("grouptab-tab-close-many"),
      onShowing(_event, ctx) {
        const info = resolve(ctx);
        const multi = info.groupable && info.targetIds.length > 1;
        ctx.setVisible?.(multi);
        if (multi) {
          setLabel(
            ctx,
            l10n.t("grouptab-menu-close-tabs-many", { count: info.targetIds.length }),
          );
        }
      },
      onCommand(_event, ctx) {
        const info = resolve(ctx);
        if (!info.windowId || info.targetIds.length < 2) {
          return;
        }
        void (async () => {
          const result = await execute("close", "tab.closeMany", {
            windowId: info.windowId,
            tabIds: info.targetIds,
          });
          if (result.ok) {
            clearSelectionIfMulti(info);
          }
        })();
      },
    },
  ];
}

/**
 * Native tab context menu ("main/tab"), Chrome-style:
 * - Add to group submenu ("New group…" first, then groups with current/locked
 *   hints) and New group from tab(s); applies to the whole multi-selection;
 * - Remove from group, Collapse / Expand group, Focus group for grouped tabs;
 * - Close selected tabs when multiple tabs are selected.
 * Every action goes through commands, so locking, audit and logging stay in
 * one place. Disabling the feature unregisters the MenuManager menu.
 */
export const tabMenuFeature: FeatureModule = {
  id: "tab-menu",
  name: "Native Tab Menu",
  version: "0.1.0",
  requires: ["groups-core"],
  enabledByDefault: true,
  setup(ctx: FeatureContext) {
    const adapter = ctx.services.tryGet<NativeMenuAdapter>("nativeMenu");
    if (!ctx.capabilities.menuManager || !adapter?.available()) {
      ctx.logger.warn(
        "tabmenu.unavailable",
        "Zotero.MenuManager is unavailable; native tab menu skipped",
      );
      return;
    }
    const groups = ctx.services.get<GroupsService>("groups");
    const tabPort = ctx.services.get<TabPort>("tabPort");
    const selection = ctx.services.tryGet<SelectionService>("selection");
    const registry = ctx.services.tryGet<Registry>("registry");
    const appInfo = ctx.services.tryGet<AppInfo>("appInfo");
    const items = buildItems({
      groups,
      tabPort,
      ...(selection ? { selection } : {}),
      hasCommand: (commandId) => Boolean(registry?.has("commands", commandId)),
      l10n: ctx.l10n,
      ui: ctx.ui,
      logger: ctx.logger,
    });
    const handle = adapter.register({
      menuId: TAB_MENU_ID,
      pluginId: appInfo?.id ?? "grouptab@group-tab.local",
      target: "main/tab",
      items,
    });
    ctx.disposables.add(handle);
    ctx.logger.info("feature.setup", "tab-menu ready", {
      menuId: TAB_MENU_ID,
      target: "main/tab",
      items: items.length,
      multiSelect: Boolean(selection),
    });
  },
};
