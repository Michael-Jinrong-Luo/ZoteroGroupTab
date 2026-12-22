import type { L10n } from "../../kernel/contracts";
import type { TabPort } from "../../core/ports";
import type { SelectionService } from "../../core/selection";
import type { GroupView } from "../../core/domain/types";
import type {
  NativeMenuContext,
  NativeMenuItemSpec,
} from "../../infrastructure/zotero/zotero-menu-adapter";
import type { GroupsService } from "../groups-core/types";

export const TAB_MENU_ID = "grouptab-tab-menu";

export interface TabMenuInfo {
  windowId?: string;
  tabId?: string;
  /** Live, groupable (non-pinned) tabs the action applies to. */
  targetIds: string[];
  /** True when the right-clicked tab exists and is not pinned. */
  groupable: boolean;
  /** Current group of each target tab. */
  boundGroupByTab: Record<string, string>;
  groups: GroupView[];
}

export function sanitizeMenuKey(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, "_") || "item";
}

export function resolveMenuWindowId(
  tabPort: TabPort,
  ctx: NativeMenuContext | undefined,
): string | undefined {
  const win = ctx?.menuElem?.ownerGlobal ?? ctx?.menuElem?.ownerDocument?.defaultView;
  if (win) {
    try {
      const id = tabPort.getWindowId(win);
      if (id) {
        return id;
      }
    } catch {
      // Fall through to scanning windows.
    }
  }
  const tabId = typeof ctx?.tabID === "string" ? ctx.tabID : undefined;
  if (tabId) {
    for (const ref of tabPort.listWindows()) {
      if (tabPort.listTabs(ref.windowId).some((tab) => tab.tabId === tabId)) {
        return ref.windowId;
      }
    }
  }
  return undefined;
}

export function resolveTabMenuInfo(
  groups: GroupsService,
  tabPort: TabPort,
  ctx: NativeMenuContext | undefined,
  selection?: SelectionService,
): TabMenuInfo {
  const tabId = typeof ctx?.tabID === "string" && ctx.tabID ? ctx.tabID : undefined;
  const windowId = resolveMenuWindowId(tabPort, ctx);
  if (!windowId || !tabId) {
    return {
      ...(windowId ? { windowId } : {}),
      ...(tabId ? { tabId } : {}),
      targetIds: [],
      groupable: false,
      boundGroupByTab: {},
      groups: [],
    };
  }
  const snapshot = groups.getWindowSnapshot(windowId);
  const liveTabs = new Map(snapshot.liveTabs.map((tab) => [tab.tabId, tab]));
  const tab = liveTabs.get(tabId);
  const selected = selection?.get(windowId) ?? [];
  const requested = selected.includes(tabId) && selected.length > 1 ? selected : [tabId];
  const targetIds = requested.filter((id) => {
    const candidate = liveTabs.get(id);
    return Boolean(candidate && !candidate.pinned);
  });
  const boundGroupByTab: Record<string, string> = {};
  for (const binding of snapshot.bindings) {
    if (!binding.orphaned && targetIds.includes(binding.tabId)) {
      boundGroupByTab[binding.tabId] = binding.groupId;
    }
  }
  return {
    windowId,
    tabId,
    targetIds,
    groupable: Boolean(tab && !tab.pinned),
    boundGroupByTab,
    groups: snapshot.groups,
  };
}

/**
 * Builds the dynamic "Add to group" submenu entries for the native tab menu.
 * Locked groups and groups that already contain every target tab are disabled
 * with a hint suffix. A trailing "New group…" entry creates a group from all
 * target tabs without leaving the submenu.
 */
export function buildAddToGroupItems(
  info: TabMenuInfo,
  onPick: (groupId: string) => void,
  l10n: L10n,
  onNewGroup?: () => void,
): NativeMenuItemSpec[] {
  const targets = info.targetIds;
  const items: NativeMenuItemSpec[] = [];
  // Chrome-style order: "New group…" first so the submenu is always actionable,
  // then the existing groups (current group marked, locked groups disabled).
  if (onNewGroup) {
    items.push({
      type: "menuitem",
      key: "new-group",
      l10nId: "grouptab-menu-new-group-short",
      label: l10n.t("grouptab-menu-new-group-short"),
      onCommand: () => onNewGroup(),
    });
  }
  if (!info.groups.length) {
    if (onNewGroup) {
      items.push({ type: "separator", key: "groups-separator" });
    }
    items.push({
      type: "menuitem",
      key: "no-groups",
      l10nId: "grouptab-menu-no-groups",
      label: l10n.t("grouptab-menu-no-groups"),
      disabled: true,
    });
    return items;
  }
  if (onNewGroup) {
    items.push({ type: "separator", key: "groups-separator" });
  }
  for (const view of info.groups) {
    const group = view.group;
    const allCurrent =
      targets.length > 0 && targets.every((id) => info.boundGroupByTab[id] === group.id);
    const locked = Boolean(group.locked);
    const disabled = locked;
    const l10nId = allCurrent
      ? "grouptab-menu-group-current-entry"
      : locked
        ? "grouptab-menu-group-locked-entry"
        : "grouptab-menu-group-entry";
    items.push({
      type: "menuitem",
      key: `group-${sanitizeMenuKey(group.id)}`,
      l10nId,
      l10nArgs: JSON.stringify({ name: group.name }),
      label: l10n.t(l10nId, { name: group.name }),
      disabled,
      onCommand: () => {
        if (!disabled) {
          onPick(group.id);
        }
      },
    });
  }
  return items;
}
