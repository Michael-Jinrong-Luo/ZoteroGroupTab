import type {
  CommandContribution,
  FeatureContext,
  FeatureModule,
  MenuContribution,
  SlotContribution,
  UiContext,
} from "../../kernel/contracts";
import { createIcon } from "../../ui/icons";
import type { GroupsService } from "../groups-core/types";

function getGroups(ctx: { services: { get<T>(id: string): T } }): GroupsService {
  return ctx.services.get<GroupsService>("groups");
}

function lockButton(ctx: any, extraClass: string): HTMLButtonElement {
  const doc: Document = ctx.document;
  const group = ctx.group;
  const locked = Boolean(group?.locked);
  const button = doc.createElement("button");
  button.type = "button";
  button.className = `gt-icon-btn gt-lock-btn ${extraClass}${locked ? " gt-locked" : ""}`;
  button.appendChild(createIcon(doc, locked ? "lock" : "unlock", 14));
  const title = ctx.l10n.t(locked ? "grouptab-group-unlock" : "grouptab-group-lock");
  button.title = title;
  button.setAttribute("aria-label", title);
  button.setAttribute("data-gt-action", "toggle-lock");
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    void ctx.execute(locked ? "group.unlock" : "group.lock", { groupId: group.id });
  });
  return button;
}

const commands: CommandContribution[] = [
  {
    id: "group.lock",
    title: "grouptab-group-lock",
    async run(args, ctx) {
      const groupId = String(args?.groupId ?? "");
      const updated = await getGroups(ctx).updateGroup(groupId, { locked: true });
      ctx.logger.info("lock.locked", "Group locked", { groupId });
      return updated;
    },
  },
  {
    id: "group.unlock",
    title: "grouptab-group-unlock",
    async run(args, ctx) {
      const groupId = String(args?.groupId ?? "");
      const updated = await getGroups(ctx).updateGroup(groupId, { locked: false });
      ctx.logger.info("lock.unlocked", "Group unlocked", { groupId });
      return updated;
    },
  },
  {
    id: "group.toggleLock",
    title: "grouptab-group-lock",
    async run(args, ctx) {
      const groups = getGroups(ctx);
      const groupId = String(args?.groupId ?? "");
      const group = groups.getGroup(groupId);
      if (!group) {
        throw new Error("Unknown group");
      }
      const next = args?.locked === undefined ? !group.locked : Boolean(args.locked);
      return groups.updateGroup(groupId, { locked: next });
    },
  },
];

const menus: MenuContribution[] = [
  {
    id: "group-lock.menu.lock",
    surface: "group",
    label: "grouptab-group-lock",
    commandId: "group.lock",
    when: (context) => !context.group?.locked,
    priority: 72,
  },
  {
    id: "group-lock.menu.unlock",
    surface: "group",
    label: "grouptab-group-unlock",
    commandId: "group.unlock",
    when: (context) => Boolean(context.group?.locked),
    priority: 72,
  },
];

const slots: SlotContribution[] = [
  {
    id: "group-lock.slot.panelHeader",
    slot: "panel.group.header",
    priority: 55,
    render(ctx) {
      return lockButton(ctx, "gt-panel-lock");
    },
  },
  {
    id: "group-lock.slot.chip",
    slot: "tabbar.groupChip.after",
    priority: 55,
    when: (ctx) => Boolean(ctx.group?.locked),
    render(ctx) {
      const doc: Document = ctx.document;
      const badge = doc.createElement("span");
      badge.className = "gt-chip-lock";
      badge.appendChild(createIcon(doc, "lock", 11));
      badge.title = ctx.l10n.t("grouptab-group-locked-notice");
      badge.setAttribute("aria-label", ctx.l10n.t("grouptab-group-locked-notice"));
      return badge;
    },
  },
];

/**
 * Group lock: protects a group's composition (close / close others / delete /
 * unbind / bind into) through cancellable `before` interceptors. Disabling the
 * feature removes the interceptors and every locked group becomes mutable again.
 */
export const groupLockFeature: FeatureModule = {
  id: "group-lock",
  name: "Group Lock",
  version: "0.1.0",
  requires: ["groups-core"],
  enabledByDefault: true,
  commands,
  menus,
  slots,
  setup(ctx: FeatureContext) {
    const groups = ctx.services.get<GroupsService>("groups");
    const ui = ctx.services.tryGet<UiContext>("ui");

    const isLocked = (groupId: unknown): boolean => {
      if (typeof groupId !== "string" || !groupId) {
        return false;
      }
      return Boolean(groups.getGroup(groupId)?.locked);
    };

    const block = (action: string, payload: Record<string, unknown>, groupId: unknown) => {
      if (!isLocked(groupId)) {
        return undefined;
      }
      ctx.logger.info("lock.blocked", "Locked group blocked an operation", {
        action,
        groupId,
        ...payload,
      });
      ui?.toast(ctx.l10n.t("grouptab-group-locked-notice"), "warn");
      return { cancel: true, reason: ctx.l10n.t("grouptab-reason-group-locked") };
    };

    ctx.disposables.add(
      ctx.events.before<any>("group:beforeDelete", (payload) => {
        if (payload?.force === true) {
          return undefined;
        }
        return block("delete", {}, payload?.groupId);
      }),
    );
    ctx.disposables.add(
      ctx.events.before<any>("group:beforeClose", (payload) =>
        block("close", {}, payload?.groupId),
      ),
    );
    ctx.disposables.add(
      ctx.events.before<any>("group:beforeArchive", (payload) =>
        block("archive", {}, payload?.groupId),
      ),
    );
    ctx.disposables.add(
      ctx.events.before<any>("tab:beforeUnbind", (payload) =>
        block("unbind", { reason: payload?.reason ?? null }, payload?.groupId),
      ),
    );
    ctx.disposables.add(
      ctx.events.before<any>("tab:beforeBind", (payload) =>
        block("bind", {}, payload?.groupId),
      ),
    );
    ctx.disposables.add(
      ctx.events.before<any>("group:beforeReorder", (payload) =>
        block("reorder", { windowId: payload?.windowId ?? null }, payload?.groupId),
      ),
    );

    ctx.logger.info("feature.setup", "group-lock ready");
  },
};
