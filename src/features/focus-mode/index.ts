import type {
  CommandContribution,
  FeatureContext,
  FeatureModule,
  MenuContribution,
  SlotContribution,
  UiContext,
} from "../../kernel/contracts";
import type { TabPort } from "../../core/ports";
import type { GroupsService } from "../groups-core/types";
import { createIcon } from "../../ui/icons";
import type { WorkspaceService } from "../workspaces/service";
import { FocusModeService } from "./service";

let service: FocusModeService | undefined;
let l10nRef: FeatureContext["l10n"] | undefined;
let groupsRef: GroupsService | undefined;
let tabPortRef: TabPort | undefined;
let uiRef: UiContext | undefined;

function requireService(): FocusModeService {
  if (!service) {
    throw new Error("focus-mode service is not ready");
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
    id: "focus.enter",
    title: "grouptab-focus-enter",
    async run(args, ctx) {
      const svc = requireService();
      const windowId = args?.windowId ?? ctx.windowId;
      const groupId = String(args?.groupId ?? "");
      if (!windowId || !groupId) {
        throw new Error("windowId and groupId are required");
      }
      const ui = ctx.services.tryGet<UiContext>("ui");
      try {
        await svc.enter(windowId, groupId);
      } catch (error) {
        const name = groupsRef?.getGroup(groupId)?.name ?? groupId;
        const view = groupsRef?.getGroupView(windowId, groupId);
        if (view && !view.members.length) {
          ui?.toast(ctx.l10n.t("grouptab-focus-empty-group"), "warn");
          void name;
        }
        throw error;
      }
      ui?.toast(
        ctx.l10n.t("grouptab-focus-entered", {
          name: groupsRef?.getGroup(groupId)?.name ?? groupId,
        }),
        "info",
      );
      ui?.refresh();
      return { windowId, groupId };
    },
  },
  {
    id: "focus.exit",
    title: "grouptab-focus-exit",
    async run(args, ctx) {
      const svc = requireService();
      const windowId = args?.windowId ?? ctx.windowId;
      if (!windowId) {
        throw new Error("windowId is required");
      }
      const ok = svc.exit(windowId);
      const ui = ctx.services.tryGet<UiContext>("ui");
      if (ok) {
        ui?.toast(ctx.l10n.t("grouptab-focus-exited"), "info");
      }
      ui?.refresh();
      return ok;
    },
  },
  {
    id: "focus.toggle",
    title: "grouptab-focus-enter",
    async run(args, ctx) {
      const svc = requireService();
      const windowId = args?.windowId ?? ctx.windowId;
      if (!windowId) {
        throw new Error("windowId is required");
      }
      const groupId = typeof args?.groupId === "string" ? args.groupId : undefined;
      const ui = ctx.services.tryGet<UiContext>("ui");
      const active = svc.isFocused(windowId, groupId);
      let focused: boolean;
      try {
        focused = await svc.toggle(windowId, groupId);
      } catch (error) {
        if (groupId && groupsRef && !groupsRef.getGroup(groupId)) {
          throw error;
        }
        ui?.toast(ctx.l10n.t("grouptab-focus-empty-group"), "warn");
        throw error;
      }
      const activeGroupId = svc.focusedGroup(windowId);
      if (focused && activeGroupId) {
        ui?.toast(
          ctx.l10n.t("grouptab-focus-entered", {
            name: groupsRef?.getGroup(activeGroupId)?.name ?? activeGroupId,
          }),
          "info",
        );
      } else if (active) {
        ui?.toast(ctx.l10n.t("grouptab-focus-exited"), "info");
      }
      ui?.refresh();
      return { focused, groupId: activeGroupId ?? null };
    },
  },
  {
    id: "focus.switchWorkspace",
    title: "grouptab-focus-switch",
    async run(args, ctx) {
      const svc = requireService();
      const windowId = args?.windowId ?? ctx.windowId;
      const workspaceId = String(args?.workspaceId ?? "");
      if (!windowId || !workspaceId) {
        throw new Error("windowId and workspaceId are required");
      }
      const groups = groupsRef;
      const ui = ctx.services.tryGet<UiContext>("ui");
      if (!groups) {
        throw new Error("groups service is unavailable");
      }
      const before = new Set(groups.getWindowSnapshot(windowId).groups.map((view) => view.group.id));
      const closeCurrent = args?.closeCurrent !== false;
      const result = await ui?.execute("workspace.open", {
        id: workspaceId,
        windowId,
        mode: closeCurrent ? "replace" : "append",
      });
      if (!result || !result.ok) {
        const reason = result?.reason ?? result?.error ?? "workspace open failed";
        throw new Error(reason);
      }
      const created = groups
        .getWindowSnapshot(windowId)
        .groups.find((view) => !before.has(view.group.id) && view.members.length > 0);
      if (created) {
        await svc.enter(windowId, created.group.id);
      }
      ctx.logger.info("focus.switched_workspace", "Switched workspace in focus mode", {
        windowId,
        workspaceId,
        closeCurrent,
        focusedGroupId: created?.group.id ?? null,
      });
      ui?.refresh();
      return { ...(result.value as Record<string, unknown>), focusedGroupId: created?.group.id ?? null };
    },
  },
];

const menus: MenuContribution[] = [
  {
    id: "focus-mode.menu.enter",
    surface: "group",
    label: "grouptab-focus-enter",
    commandId: "focus.toggle",
    args: (context) => ({ groupId: context.groupId }),
    when: (context) => !service?.isFocused(context.windowId, context.groupId),
    priority: 76,
  },
  {
    id: "focus-mode.menu.exit",
    surface: "group",
    label: "grouptab-focus-exit",
    commandId: "focus.toggle",
    args: (context) => ({ groupId: context.groupId }),
    when: (context) => Boolean(service?.isFocused(context.windowId, context.groupId)),
    priority: 76,
  },
];

const slots: SlotContribution[] = [
  {
    id: "focus-mode.slot.groupHeader",
    slot: "panel.group.header",
    priority: 65,
    render(ctx) {
      const svc = requireService();
      const doc: Document = ctx.document;
      const l10n = ctx.l10n;
      const focused = svc.isFocused(ctx.windowId, ctx.group.id);
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = `gt-icon-btn gt-focus-btn${focused ? " gt-active" : ""}`;
      btn.appendChild(createIcon(doc, "target", 14));
      const title = l10n.t(focused ? "grouptab-focus-exit" : "grouptab-focus-enter");
      btn.title = title;
      btn.setAttribute("aria-label", title);
      btn.setAttribute("data-gt-action", "toggle-focus");
      btn.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        void ctx.execute("focus.toggle", { groupId: ctx.group.id });
      });
      return btn;
    },
  },
  {
    id: "focus-mode.slot.panel",
    slot: "hub.panels",
    title: "grouptab-focus-title",
    icon: "target",
    priority: 36,
    render(ctx) {
      const svc = requireService();
      const doc: Document = ctx.document;
      const l10n = ctx.l10n;
      const windowId = ctx.windowId as string;
      const activeGroupId = svc.focusedGroup(windowId);
      const details = doc.createElement("details");
      details.className = "gt-details gt-focus";
      const summary = doc.createElement("summary");
      summary.appendChild(el(doc, "span", "gt-summary-label", l10n.t("grouptab-focus-title")));
      if (activeGroupId) {
        summary.appendChild(
          el(doc, "span", "gt-focus-badge", l10n.t("grouptab-focus-active", {
            name: groupsRef?.getGroup(activeGroupId)?.name ?? activeGroupId,
          })),
        );
      }
      details.appendChild(summary);
      const body = el(doc, "div", "gt-details-body");

      if (activeGroupId) {
        const activeRow = el(doc, "div", "gt-focus-active-row");
        activeRow.appendChild(
          el(
            doc,
            "span",
            "gt-focus-active-text",
            l10n.t("grouptab-focus-active", {
              name: groupsRef?.getGroup(activeGroupId)?.name ?? activeGroupId,
            }),
          ),
        );
        activeRow.appendChild(
          button(doc, "gt-btn gt-focus-exit", l10n.t("grouptab-focus-exit"), () => {
            void ctx.execute("focus.exit", {});
          }),
        );
        body.appendChild(activeRow);
      }

      body.appendChild(el(doc, "div", "gt-recovery-subtitle", l10n.t("grouptab-focus-switch")));
      const workspaces = ctx.services?.tryGet?.("workspaces") as WorkspaceService | undefined;
      const items = workspaces?.list?.() ?? [];
      const list = el(doc, "div", "gt-focus-list");
      if (!items.length) {
        list.appendChild(el(doc, "div", "gt-empty", l10n.t("grouptab-focus-no-workspaces")));
      }
      for (const workspace of items) {
        const row = el(doc, "div", "gt-focus-row");
        const main = el(doc, "div", "gt-focus-main");
        main.appendChild(el(doc, "div", "gt-focus-name", workspace.name));
        row.appendChild(main);
        const actions = el(doc, "div", "gt-focus-actions");
        actions.appendChild(
          button(
            doc,
            "gt-btn gt-focus-switch-btn",
            l10n.t("grouptab-focus-switch-close"),
            () => {
              void ctx.execute("focus.switchWorkspace", {
                workspaceId: workspace.id,
                closeCurrent: true,
              });
            },
          ),
        );
        actions.appendChild(
          button(doc, "gt-btn gt-focus-append-btn", l10n.t("grouptab-focus-switch"), () => {
            void ctx.execute("focus.switchWorkspace", {
              workspaceId: workspace.id,
              closeCurrent: false,
            });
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
 * Focus mode: show only one group's tabs in the native tab bar (pinned tabs
 * stay), hide other groups' overlay chips, and switch between workspaces
 * (closing current grouped tabs or appending). Exposes `focusMode` service.
 */
export const focusModeFeature: FeatureModule = {
  id: "focus-mode",
  name: "Focus Mode",
  version: "0.1.0",
  requires: ["groups-core"],
  enabledByDefault: true,
  commands,
  menus,
  slots,
  events: [
    {
      event: "window:unloaded",
      type: "on",
      handler: (payload: any) => {
        if (payload?.windowId) {
          service?.detachWindow(payload.windowId);
        }
      },
    },
  ],
  setup(ctx: FeatureContext) {
    const groups = ctx.services.get<GroupsService>("groups");
    const tabPort = ctx.services.get<TabPort>("tabPort");
    l10nRef = ctx.l10n;
    groupsRef = groups;
    tabPortRef = tabPort;
    uiRef = ctx.services.tryGet<UiContext>("ui") ?? ctx.ui;
    void l10nRef;
    void tabPortRef;
    void uiRef;
    service = new FocusModeService({
      groups,
      tabPort,
      logger: ctx.logger,
      events: ctx.events,
    });
    const svc = service;
    ctx.services.provide("focusMode", svc);
    ctx.disposables.addFn(() => {
      svc.dispose();
      if (service === svc) {
        service = undefined;
      }
    });
    ctx.logger.info("feature.setup", "focus-mode ready");
  },
};
